import type { Client, TextChannel } from 'discord.js';
import { sessionManager, type ActiveSession } from './sessionManager.js';
import { saveSessionToGuild } from './sessionStore.js';
import { findStatusMessage } from './restore.js';
import { stopTyping } from './eventHandler.js';
import { createPermissionCallback } from '../interactions/permissionHandler.js';
import { buildStatusEmbed, COLORS } from '../formatters/embedBuilder.js';
import { displayPath } from '../interactions/directoryBrowser.js';
import { endTurn } from './toolThreads.js';

export interface ClearedSession {
  fresh: ActiveSession;
  /** Directory and model as the status embed shows them. */
  rawCwd: string;
  model: string;
  previousName?: string;
}

/**
 * Drop the conversation and start a fresh Claude session in this channel: same directory, model,
 * permission mode and effort, new session id, no session name. The old session is stopped.
 * Used by `/a4d clear` and by the automatic handoff (sessions/autoHandoff.ts).
 */
export async function clearSession(channel: TextChannel, session: ActiveSession, client: Client): Promise<ClearedSession> {
  // Stop first: a message that came in while we wait for Discord below would otherwise go to the old session and die with it.
  if (session.state !== 'stopped' && session.state !== 'archived') sessionManager.stopSession(channel.id);
  stopTyping(channel.id);
  endTurn(channel.id);
  const previousName = session.sessionName;

  const statusMsg = await findStatusMessage(channel, client.user?.id).catch(() => null);
  const rawCwd = statusMsg?.embeds[0]?.fields.find((f) => f.name === 'Directory')?.value ?? displayPath(session.cwd);
  const model = statusMsg?.embeds[0]?.fields.find((f) => f.name === 'Model')?.value || 'opus';

  const fresh = sessionManager.createSession(
    session.guildId,
    session.userId,
    channel.id,
    session.cwd,
    model,
    createPermissionCallback(channel, session.userId),
    client,
    session.permissionMode,
    session.effort,
  );
  fresh.threadMode = session.threadMode;
  fresh.inboxWatch = session.inboxWatch; // the watch starts again once the fresh session is named
  // The new id arrives with the init message and is persisted then. No session name: the next
  // "너는 <세션명>" message runs the start procedure.
  saveSessionToGuild(session.guildId, channel.id, '', session.cwd, session.userId, session.effort, session.permissionMode, undefined, session.threadMode);

  if (statusMsg) {
    await statusMsg
      .edit({
        embeds: [
          buildStatusEmbed({
            status: 'Session Active',
            color: COLORS.IDLE,
            cwd: rawCwd,
            model,
            sessionId: fresh.sessionId || 'pending',
            costUsd: 0,
            startedAt: fresh.createdAt,
            permissionMode: session.permissionMode,
          }),
        ],
      })
      .catch((err) => console.warn('[clear] Failed to update status embed:', err));
  }
  return { fresh, rawCwd, model, previousName };
}
