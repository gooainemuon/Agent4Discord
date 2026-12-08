import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
  type TextChannel,
} from 'discord.js';
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { COLORS } from '../formatters/embedBuilder.js';
import { formatToolInput, getToolEmoji } from '../formatters/toolFormatter.js';
import { sessionManager } from '../sessions/sessionManager.js';
import { isAutoAllowed } from '../utils/autoAllow.js';
import { notifyDeck } from '../utils/deckNotify.js';

// Tools whose "Always Allow" would be far broader than the one request shown.
const NO_ALWAYS_ALLOW = new Set(['Bash']);

interface PendingPermission {
  resolve: (result: PermissionResult) => void;
  channelId: string;
  messageId: string;
  userId: string; // session owner
  toolName: string;
  toolInput: Record<string, unknown>;
  /** Deny and disable the buttons because the session ended. */
  cancel: () => void;
}

const pendingPermissions = new Map<string, PendingPermission>();

/** Deny every open request of a channel whose session ended, so no button is left that nothing waits on. */
export function cancelPendingPermissions(channelId: string): void {
  for (const pending of [...pendingPermissions.values()]) {
    if (pending.channelId === channelId) pending.cancel();
  }
}

sessionManager.on('stopped', (channelId: string) => cancelPendingPermissions(channelId));

/**
 * Tell deck what the user answered, once no other request is open in the channel: tools called side
 * by side each post one, and the session waits until the last is answered.
 */
function notifyAnswered(channelId: string, word: 'allow' | 'deny'): void {
  for (const pending of pendingPermissions.values()) {
    if (pending.channelId === channelId) return;
  }
  notifyDeck(sessionManager.getSession(channelId)?.sessionId ?? '', word);
}

// Per-channel set of tool names that the user has "Always Allowed"
const alwaysAllowedTools = new Map<string, Set<string>>();

export function isToolAlwaysAllowed(channelId: string, toolName: string): boolean {
  return alwaysAllowedTools.get(channelId)?.has(toolName) ?? false;
}

export function clearAlwaysAllowed(channelId: string): void {
  alwaysAllowedTools.delete(channelId);
}

/**
 * Request tool permission via Discord buttons.
 * Returns a promise that resolves when the user clicks Allow/Deny. There is no timeout: the request
 * stays open as long as the session lives (user 2026-10-01) and is denied when the session stops.
 */
export async function requestPermission(
  channel: TextChannel,
  userId: string,
  toolName: string,
  toolInput: Record<string, unknown>,
): Promise<PermissionResult> {
  // Only sensitive calls are asked: destructive, outward-facing or secret-touching (see autoAllow.ts)
  if (isAutoAllowed(toolName, toolInput)) {
    return { behavior: 'allow', updatedInput: toolInput };
  }

  // Check if user has "Always Allowed" this tool for this session
  if (isToolAlwaysAllowed(channel.id, toolName)) {
    return { behavior: 'allow', updatedInput: toolInput };
  }

  const requestId = randomUUID().slice(0, 8); // short ID for customId limit

  // Build permission embed
  const emoji = getToolEmoji(toolName);
  const inputPreview = formatToolInput(toolName, toolInput as Record<string, any>);
  const embed = new EmbedBuilder()
    .setTitle(`${emoji} Permission Request`)
    .setDescription(`**Tool:** ${toolName}\n\n${inputPreview.slice(0, 3000)}`)
    .setColor(COLORS.PERMISSION)
    .setFooter({ text: 'Waits until you answer. Denied if the session ends.' });

  // Build buttons. No "Always Allow" for Bash: it is remembered per tool name, so one click would
  // allow every later shell command in the channel (rm -rf, push --force, curl | sh). Allow recurring
  // commands with settings.json rules instead; only risky commands get here at all (autoAllow.ts).
  const offerAlways = !NO_ALWAYS_ALLOW.has(toolName);
  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`a4d:perm:${requestId}:allow`)
      .setLabel('Allow')
      .setStyle(ButtonStyle.Success),
    ...(offerAlways
      ? [
          new ButtonBuilder()
            .setCustomId(`a4d:perm:${requestId}:always`)
            .setLabel('Always Allow')
            .setStyle(ButtonStyle.Primary),
        ]
      : []),
    new ButtonBuilder()
      .setCustomId(`a4d:perm:${requestId}:deny`)
      .setLabel('Deny')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`a4d:perm:${requestId}:details`)
      .setLabel('Details')
      .setStyle(ButtonStyle.Secondary),
  );

  const msg = await channel.send({ content: `<@${userId}>`, embeds: [embed], components: [row] });

  return new Promise((resolve) => {
    pendingPermissions.set(requestId, {
      resolve: (result) => {
        pendingPermissions.delete(requestId);
        resolve(result);
      },
      cancel: () => {
        pendingPermissions.delete(requestId);
        const cancelledEmbed = EmbedBuilder.from(embed)
          .setTitle(`${emoji} Permission Request (Session Ended)`)
          .setColor(COLORS.STOPPED);
        msg.edit({ embeds: [cancelledEmbed], components: [buildDisabledRow()] }).catch(() => {});
        resolve({ behavior: 'deny', message: 'Session ended before the request was answered' });
      },
      channelId: channel.id,
      messageId: msg.id,
      userId,
      toolName,
      toolInput,
    });

    // The session may have ended while the message was being sent: 'stopped' found nothing to cancel then.
    const live = sessionManager.getSession(channel.id);
    if (!live || live.state === 'stopped' || live.state === 'archived') {
      pendingPermissions.get(requestId)?.cancel();
    } else {
      notifyDeck(live.sessionId, 'ask');
    }
  });
}

/**
 * Handle permission button interactions.
 */
export async function handlePermission(interaction: ButtonInteraction): Promise<void> {
  const parts = interaction.customId.split(':');
  // a4d:perm:{requestId}:{action}
  const requestId = parts[2];
  const action = parts[3];

  const pending = pendingPermissions.get(requestId);
  if (!pending) {
    await interaction.reply({ content: 'This permission request has expired.', flags: MessageFlags.Ephemeral });
    return;
  }

  // Only session owner can approve/deny
  if (interaction.user.id !== pending.userId) {
    await interaction.reply({ content: 'Only the session owner can approve or deny this.', flags: MessageFlags.Ephemeral });
    return;
  }

  if (action === 'details') {
    // Show full input as ephemeral (don't resolve/delete)
    const fullInput = JSON.stringify(pending.toolInput, null, 2);
    const truncated = fullInput.length > 1900 ? fullInput.slice(0, 1900) + '\n...' : fullInput;
    await interaction.reply({
      content: `\`\`\`json\n${truncated}\n\`\`\``,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (action === 'allow') {
    const embed = EmbedBuilder.from(interaction.message.embeds[0])
      .setTitle('Permission Granted')
      .setColor(COLORS.IDLE);
    pending.resolve({ behavior: 'allow', updatedInput: pending.toolInput }); // first: a failed edit must not leave the tool waiting
    notifyAnswered(pending.channelId, 'allow');
    await interaction.update({ embeds: [embed], components: [buildDisabledRow()] }).catch(() => {});
  } else if (action === 'always') {
    // Add to always-allowed set for this channel/session
    if (!alwaysAllowedTools.has(pending.channelId)) {
      alwaysAllowedTools.set(pending.channelId, new Set());
    }
    alwaysAllowedTools.get(pending.channelId)!.add(pending.toolName);

    const embed = EmbedBuilder.from(interaction.message.embeds[0])
      .setTitle(`Permission Granted (Always: ${pending.toolName})`)
      .setColor(COLORS.IDLE);
    pending.resolve({ behavior: 'allow', updatedInput: pending.toolInput }); // first: a failed edit must not leave the tool waiting
    notifyAnswered(pending.channelId, 'allow');
    await interaction.update({ embeds: [embed], components: [buildDisabledRow()] }).catch(() => {});
  } else if (action === 'deny') {
    const embed = EmbedBuilder.from(interaction.message.embeds[0])
      .setTitle('Permission Denied')
      .setColor(COLORS.STOPPED);
    pending.resolve({ behavior: 'deny', message: 'User denied via Discord' });
    notifyAnswered(pending.channelId, 'deny');
    await interaction.update({ embeds: [embed], components: [buildDisabledRow()] }).catch(() => {});
  }
}

function buildDisabledRow(): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder().setCustomId('a4d:perm:x:allow').setLabel('Allow').setStyle(ButtonStyle.Success).setDisabled(true),
    new ButtonBuilder().setCustomId('a4d:perm:x:always').setLabel('Always Allow').setStyle(ButtonStyle.Primary).setDisabled(true),
    new ButtonBuilder().setCustomId('a4d:perm:x:deny').setLabel('Deny').setStyle(ButtonStyle.Danger).setDisabled(true),
    new ButtonBuilder().setCustomId('a4d:perm:x:details').setLabel('Details').setStyle(ButtonStyle.Secondary).setDisabled(true),
  );
}

// Write-category tools denied in plan mode
const WRITE_TOOLS = new Set(['Edit', 'Write', 'Bash', 'NotebookEdit']);

/**
 * Create a canUseTool callback that respects the session's current permissionMode.
 * The mode is read at call time, so runtime changes via /a4d permission take effect immediately.
 */
export function createPermissionCallback(
  channel: TextChannel,
  userId: string,
): (toolName: string, toolInput: Record<string, unknown>) => Promise<PermissionResult> {
  return async (toolName, toolInput) => {
    const session = sessionManager.getSession(channel.id);
    const mode = session?.permissionMode ?? 'default';

    if (mode === 'bypassPermissions') {
      return { behavior: 'allow', updatedInput: toolInput };
    }

    if (mode === 'acceptEdits' && (toolName === 'Edit' || toolName === 'Write')) {
      return { behavior: 'allow', updatedInput: toolInput };
    }

    if (mode === 'plan' && WRITE_TOOLS.has(toolName)) {
      return { behavior: 'deny', message: 'Write operations are not allowed in plan mode.' };
    }

    return requestPermission(channel, userId, toolName, toolInput);
  };
}
