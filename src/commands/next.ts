import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSessionChannel } from './sessionChannel.js';
import { loadConfig } from '../config.js';
import { isValidSessionName } from '../sessions/handoff.js';
import { nameLane } from '../sessions/laneStart.js';
import { autoHandoffThreshold, requestHandoffNext } from '../sessions/autoHandoff.js';

/**
 * Handle `/a4d next [message] [name]` -- /a4d handoff, /a4d clear and "너는 <세션명>" in one go: the session
 * writes its handoff (a new note, or one more entry in an open work note), the bot checks that it is
 * there, clears the conversation and starts the lane again. A running turn and background tasks go
 * first. `message` goes to the new session after "너는 <세션명>"; `name` names an unnamed session.
 */
export async function handleNext(interaction: ChatInputCommandInteraction): Promise<void> {
  const ctx = await requireSessionChannel(interaction, { liveOnly: true });
  if (!ctx) return;
  const { channel, session } = ctx;

  const nameOpt = interaction.options.getString('name')?.trim();
  if (nameOpt && !isValidSessionName(nameOpt)) {
    await interaction.reply({
      content: '세션명은 글자/숫자로 시작하고 글자, 숫자, `.`, `_`, `-` 만 쓸 수 있습니다 (60자 이내).',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const name = nameOpt ?? session.sessionName;
  if (!name) {
    await interaction.reply({
      content: '이 세션에는 세션명이 없습니다. `name` 옵션을 주거나, 세션을 `너는 <세션명>` 으로 시작하세요.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const message = interaction.options.getString('message')?.trim() || undefined;

  await interaction.deferReply();
  if (nameOpt) nameLane(session, nameOpt);

  // The same threshold the automatic handoff uses (read once when the bot started).
  const threshold = autoHandoffThreshold() ?? loadConfig().autoHandoffContextPct;
  const outcome = await requestHandoffNext(interaction.client, channel, session, threshold, message);
  // requestHandoffNext reports errors to the channel itself; this reply only says what happens next.
  const when = {
    started: '인계를 요청했습니다. 기록이 생기면 비우고 새 세션으로 시작합니다.',
    joined: '이미 인계가 진행 중입니다. 기록이 생기면 비우고 새 세션으로 시작합니다.',
    turn: '지금 턴(또는 기다리는 메시지)이 끝나면 인계를 요청합니다.',
    tasks: `백그라운드 작업 ${session.backgroundTasks?.size ?? 0} 개가 끝나면 인계를 요청합니다(정리 모드를 알렸습니다).`,
    retry: '같은 분에 쓴 인계 노트가 있어 1분 뒤에 인계를 요청합니다.',
    queued: '진행 중인 인계 단계가 끝나면 이어서 처리합니다.',
    failed: '인계를 시작하지 못했습니다. 채널의 오류 안내를 보세요.',
  }[outcome];
  await interaction.editReply({
    content: `⏭️ **${name}** 넘기기: ${when}` + (message ? `\n새 세션에 전할 말: ${message.length > 200 ? `${message.slice(0, 200)}…` : message}` : ''),
  });
}
