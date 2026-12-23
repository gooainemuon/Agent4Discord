import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { sessionManager } from '../sessions/sessionManager.js';
import { requireSessionChannel } from './sessionChannel.js';
import { loadConfig } from '../config.js';
import { clearSession } from '../sessions/clearSession.js';

/**
 * Handle `/a4d clear` -- drop the conversation and start a fresh Claude session in this channel:
 * same directory, model, permission mode and effort, new session id, no session name. The old
 * session is stopped; `/a4d resume` cannot bring it back here, so hand off first if it matters.
 */
export async function handleClear(interaction: ChatInputCommandInteraction): Promise<void> {
  const ctx = await requireSessionChannel(interaction);
  if (!ctx) return;
  const { guild, channel, session } = ctx;

  const wasLive = session.state !== 'stopped' && session.state !== 'archived';
  if (!wasLive) {
    const maxSessions = loadConfig().maxSessionsPerUser;
    if (sessionManager.liveSessionCount(session.userId, guild.id) >= maxSessions) {
      await interaction.reply({
        content: `You already have ${maxSessions} active sessions. Close one before starting a new one.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  }

  await interaction.deferReply();

  const { rawCwd, model, previousName } = await clearSession(channel, session, interaction.client);

  await interaction.editReply({
    content:
      `🧹 대화 컨텍스트를 비우고 새 세션을 시작했습니다 (\`${rawCwd}\`, ${model}).` +
      (previousName ? ` 이전 세션명: **${previousName}**.` : '') +
      ` \`너는 <세션명>\` 으로 시작하면 그 이름의 최신 인계 폴더를 읽고 이어갑니다.`,
  });
}
