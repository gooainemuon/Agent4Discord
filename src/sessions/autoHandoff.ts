// Automatic handoff: when a named session is idle (turn over, no background task) and its context use
// is at least autoHandoffContextPct, the bot asks it to write a handoff, checks that the note is there
// after that turn, clears the conversation and starts the lane again with "너는 <세션명>".
// The same steps as /a4d handoff → /a4d clear → "너는 <세션명>", without the user.
// - Over the threshold with background tasks still running: one wind-down notice (start nothing new),
//   then the handoff once they are done.
// - The lane's newest note has an open work note (a task over several sessions): the session appends an
//   entry to it instead of writing a new note, and the new session goes on to the task's end point.
// - /a4d next runs the same steps when the user asks, whatever the context use (requestHandoffNext).
// - Idle means the turn is over and the CLI has no user send queued (result.queued_turn_count): a message
//   sent mid-turn may run as a turn of its own after this result, or be folded into the running turn.
// - The step is taken after each turn's result, and also when the last background task ends and the CLI
//   stays quiet for a while (it may not run a turn of its own for the task's end).
import fs from 'node:fs';
import type { Client, TextChannel } from 'discord.js';
import { sessionManager, type ActiveSession } from './sessionManager.js';
import {
  buildHandoffPrompt,
  buildWindDownPrompt,
  buildWorkNotePrompt,
  findLatestHandoff,
  handoffRootsFor,
  handoffWritten,
  planHandoff,
  readWorkNote,
  workNoteGrew,
  type HandoffBy,
} from './handoff.js';
import { clearSession } from './clearSession.js';
import { prepareLaneMessage } from './laneStart.js';
import { startTyping } from './eventHandler.js';
import { displayPath } from '../interactions/directoryBrowser.js';

/** At most this many completed automatic handoffs per channel within WINDOW_MS; more means something loops. */
export const MAX_PER_WINDOW = 3;
/** At most this many handoff requests (asking again after a turn slipped in counts too) within WINDOW_MS. */
export const MAX_REQUESTS_PER_WINDOW = 6;
const WINDOW_MS = 60 * 60 * 1000;

export type AutoHandoffStep =
  | 'none' // nothing to do
  | 'wind_down' // a handoff is due but background tasks run: tell the session to start nothing new
  | 'start' // ask the session to write its handoff
  | 'wait' // a handoff is under way but the session is not idle yet
  | 'clear' // the note is there and nothing ran after the handoff turn: clear and start the lane again
  | 'stale' // something else ran after the handoff request: the note may miss it, ask again
  | 'give_up'; // the handoff turn ended without a note

export interface AutoHandoffState {
  /** autoHandoffContextPct; 0 = off. */
  threshold: number;
  /** Context use after this turn, or null when unknown. */
  pct: number | null;
  sessionName?: string;
  /** Turn over and nothing queued. */
  idle: boolean;
  /** Background tasks still running. */
  busy: boolean;
  /** A handoff was asked for and its note is awaited. */
  inProgress: boolean;
  /** Since the handoff request: messages sent after it, turns ended. */
  sentAfter: number;
  resultsAfter: number;
  /** The awaited note is there. */
  noteWritten: boolean;
  /** Automatic handoff is off for this session. */
  off: boolean;
  /** The wind-down notice already went out in this session. */
  windDownSent?: boolean;
  /** The user asked with /a4d next: the threshold and the off switch do not count. */
  forced?: boolean;
}

export function decideAutoHandoff(s: AutoHandoffState): AutoHandoffStep {
  if (s.inProgress) {
    if (!s.idle || s.busy) return 'wait';
    if (s.resultsAfter < 1) return 'wait'; // the handoff turn has not ended yet
    // Exactly the handoff turn ran: anything more (user, inbox, a task's own turn) is not in the note.
    if (s.sentAfter > 0 || s.resultsAfter > 1) return 'stale';
    return s.noteWritten ? 'clear' : 'give_up';
  }
  if (!s.sessionName) return 'none';
  if (!s.forced && (s.threshold <= 0 || s.off || s.pct === null || s.pct < s.threshold)) return 'none';
  if (!s.idle) return 'none';
  if (s.busy) return s.windDownSent ? 'none' : 'wind_down';
  return 'start';
}

/** Channels whose automatic handoff step is running (result events can overlap). */
const running = new Set<string>();
/** Channels where a step was asked for while one ran: take it again once that one is done. */
const rerun = new Map<string, () => void>();
/** Each channel's context use at its last known turn end, for a step not set off by a turn's result. */
const lastPct = new Map<string, number>();
/** One pending quiet-check per channel after its last background task ended. */
const quietChecks = new Map<string, ReturnType<typeof setTimeout>>();
/** How long the CLI must stay quiet after the last background task ends before the bot takes the step itself. */
export const QUIET_MS = 10_000;

/** autoHandoffContextPct as the event handlers read it at start (null before), so /a4d next uses the same value. */
let configuredThreshold: number | null = null;
export function setAutoHandoffThreshold(pct: number): void {
  configuredThreshold = pct;
}
export function autoHandoffThreshold(): number | null {
  return configuredThreshold;
}
/** When each channel's recent automatic handoffs cleared the session, and when they were asked for. */
const recent = new Map<string, number[]>();
const requested = new Map<string, number[]>();
/** One pending retry per channel (a note of the same minute already exists). */
const retries = new Map<string, ReturnType<typeof setTimeout>>();

/** The two ways in: /a4d next, or the threshold at this context use. */
type Asked = Exclude<HandoffBy, 'handoff'>;

/** How the channel lines name the two ways in. */
const label = (byNext: boolean): string => (byNext ? '넘기기(`/a4d next`)' : '자동 인계');

/** What one call did: the step taken, or why none was. */
export type AutoHandoffRun =
  | AutoHandoffStep
  | 'retry' // a note of this minute exists: asked again in a minute
  | 'limited' // too many automatic handoffs this hour: turned off
  | 'skipped' // another step was running: this one runs again after it
  | 'gone' // the channel has another session now
  | 'error';

/** Whether the session is between turns with nothing queued for the CLI. */
function isIdle(session: ActiveSession): boolean {
  return session.state === 'idle' && session.pendingMessages.length === 0 && !(session.queuedTurns! > 0);
}

/** Called after every turn's result with the context use the status line showed. */
export async function runAutoHandoff(
  client: Client,
  channel: TextChannel,
  session: ActiveSession,
  pct: number | null,
  threshold: number,
): Promise<AutoHandoffRun> {
  if (sessionManager.getSession(channel.id) !== session) return 'gone';
  if (pct !== null) lastPct.set(channel.id, pct);
  if (running.has(channel.id)) {
    // A result or /a4d next that came in meanwhile is not dropped: look again once the running step is done.
    rerun.set(channel.id, () => void runAutoHandoff(client, channel, session, pct ?? lastPct.get(channel.id) ?? null, threshold));
    return 'skipped';
  }

  // The first turn of a session the bot started: if the start alone is over the threshold, every
  // new session would hand off at once. Stop here instead of looping.
  if (session.autoHandoffFresh && session.resultCount >= 1) {
    session.autoHandoffFresh = false;
    if (threshold > 0 && pct !== null && pct >= threshold) {
      session.autoHandoffOff = true;
      await channel
        .send(
          `⚠️ 자동 인계: 새 세션 시작만으로 ctx ${pct.toFixed(1)}% 라 문턱 ${threshold}% 를 넘습니다. ` +
            `되풀이를 막으려고 이 세션에서는 자동 인계를 끕니다. 문턱(autoHandoffContextPct)을 올리세요.`,
        )
        .catch(() => {});
      if (!session.handoffNext) return 'none';
    }
  }

  const pending = session.autoHandoff;
  const forced = !!session.handoffNext;
  const step = decideAutoHandoff({
    threshold,
    pct,
    sessionName: session.sessionName,
    idle: isIdle(session),
    busy: (session.backgroundTasks?.size ?? 0) > 0,
    inProgress: !!pending,
    sentAfter: pending ? session.sentCount - pending.sentAt : 0,
    resultsAfter: pending ? session.resultCount - pending.resultsAt : 0,
    noteWritten:
      !!pending &&
      (pending.workNote ? workNoteGrew(pending.workNote.path, pending.workNote.size) : handoffWritten(pending.target, pending.kind)),
    off: !!session.autoHandoffOff,
    windDownSent: !!session.autoHandoffWindDown,
    forced,
  });
  if (step === 'none' || step === 'wait') return step;

  // pct is known whenever the threshold set this off; /a4d next does not need it.
  const by: Asked = forced ? 'next' : { autoPct: pct ?? threshold };
  running.add(channel.id);
  let outcome: AutoHandoffRun = step;
  try {
    if (step === 'start') {
      const asked = await start(client, channel, session, by, threshold);
      if (asked !== 'requested') outcome = asked;
    }
    else if (step === 'wind_down') {
      session.autoHandoffWindDown = true;
      sessionManager.sendMessage(channel.id, buildWindDownPrompt(by));
      startTyping(channel);
      await channel
        .send(
          `🔁 ${label(forced)}: ${forced ? '' : `ctx ${(pct ?? threshold).toFixed(1)}% ≥ ${threshold}% 인데 `}` +
            `백그라운드 작업 ${session.backgroundTasks.size} 개가 돌고 있어 ` +
            `정리 모드(새 작업 띄우지 않기)를 알렸습니다. 끝나면 인계를 요청합니다.`,
        )
        .catch(() => {});
    } else if (step === 'clear') await clearAndRestart(client, channel, session, pending!);
    else if (step === 'stale') {
      // Ask again for a record that covers what ran meanwhile (a new note, or one more work note entry; nothing is edited).
      session.autoHandoff = undefined;
      if (pending!.next) session.handoffNext = pending!.next;
      await channel.send(`🔁 ${label(!!pending!.next)}: 인계 요청 뒤에 다른 턴이 돌아 인계 기록을 새로 받습니다.`).catch(() => {});
      const asked = await start(client, channel, session, pending!.next ? 'next' : by, threshold);
      if (asked !== 'requested') outcome = asked;
    } else {
      session.autoHandoff = undefined;
      // A handoff the user asked for says nothing about the automatic one: only that one turns itself off.
      if (!pending!.next) session.autoHandoffOff = true;
      await channel
        .send(
          (pending!.workNote
            ? `⚠️ ${label(!!pending!.next)}: 인계작업노트 \`${displayPath(pending!.workNote.path)}\` 에 새 항목이 붙지 않아 컨텍스트를 비우지 않았습니다. `
            : `⚠️ ${label(!!pending!.next)}: 인계 노트 \`${displayPath(pending!.target)}\` 가 생기지 않아 컨텍스트를 비우지 않았습니다. `) +
            (pending!.next
              ? `\`/a4d next\` 를 다시 부르거나 \`/a4d handoff\` → \`/a4d clear\` 로 직접 넘기세요.`
              : `이 세션에서는 자동 인계를 다시 하지 않습니다. \`/a4d handoff\` → \`/a4d clear\` 로 직접 넘기세요.`),
        )
        .catch(() => {});
    }
  } catch (err) {
    console.error('[auto-handoff] Failed:', err);
    outcome = 'error';
    // As when no note came: a handoff the user asked for leaves the automatic one on.
    const byNext = forced || !!pending?.next;
    session.autoHandoff = undefined;
    session.handoffNext = undefined;
    if (!byNext) session.autoHandoffOff = true;
    await channel
      .send(
        `⚠️ ${label(byNext)} 중 오류가 나서 멈췄습니다. 로그를 확인하세요.` +
          (byNext ? ' `/a4d next` 를 다시 부르거나 `/a4d handoff` → `/a4d clear` 로 직접 넘기세요.' : ' 이 세션에서는 자동 인계를 다시 하지 않습니다.') +
          (sessionManager.getSession(channel.id)?.state === 'stopped' ? ' 세션이 멈춰 있으면 `/a4d resume` 으로 다시 여세요.' : ''),
      )
      .catch(() => {});
  } finally {
    running.delete(channel.id);
    const again = rerun.get(channel.id);
    rerun.delete(channel.id);
    if (again) setImmediate(again);
  }
  return outcome;
}

/**
 * The last background task ended. When nothing else ends the wait (the CLI runs no turn of its own for it,
 * so no result comes), take the step after QUIET_MS without any event from the CLI.
 */
export function onBackgroundDone(client: Client, channel: TextChannel, session: ActiveSession, threshold: number): void {
  if (!session.handoffNext && !session.autoHandoff && !session.autoHandoffWindDown) return; // nothing waits for the tasks
  clearTimeout(quietChecks.get(channel.id));
  quietChecks.set(
    channel.id,
    setTimeout(() => {
      quietChecks.delete(channel.id);
      if (sessionManager.getSession(channel.id) !== session || !isIdle(session) || session.backgroundTasks.size > 0) return;
      if (Date.now() - (session.lastEventAt ?? 0) < QUIET_MS) return; // a turn of the CLI's own runs; its result takes the step
      void runAutoHandoff(client, channel, session, lastPct.get(channel.id) ?? null, threshold);
    }, QUIET_MS),
  );
}

export type HandoffNextOutcome =
  | 'started' // the handoff request went to the session
  | 'joined' // a handoff was already under way; it now ends as this one
  | 'turn' // the running turn (or a queued one) goes first
  | 'tasks' // background tasks go first (the wind-down notice went out)
  | 'retry' // a note of this minute exists: asked in a minute
  | 'queued' // another handoff step was running: this one follows it
  | 'failed'; // an error stopped it (the channel was told)

/**
 * /a4d next: hand the named session over at the next idle moment whatever its context use, with the
 * automatic handoff's steps. `message` goes to the new session after "너는 <세션명>".
 */
export async function requestHandoffNext(
  client: Client,
  channel: TextChannel,
  session: ActiveSession,
  threshold: number,
  message?: string,
): Promise<HandoffNextOutcome> {
  const next = message ? { message } : {};
  if (session.autoHandoff) {
    session.autoHandoff.next = { ...session.autoHandoff.next, ...next };
    return 'joined';
  }
  session.handoffNext = next;
  const run = await runAutoHandoff(client, channel, session, null, threshold);
  if (run === 'error' || run === 'gone') return 'failed';
  if (run === 'skipped') return 'queued';
  if (session.autoHandoff) return 'started';
  if (run === 'retry') return 'retry';
  if (run === 'wind_down') return 'tasks';
  return session.backgroundTasks.size > 0 && isIdle(session) ? 'tasks' : 'turn';
}

/** Ask the session for its handoff; 'retry' and 'limited' when it was not asked. */
async function start(
  client: Client,
  channel: TextChannel,
  session: ActiveSession,
  by: Asked,
  threshold: number,
): Promise<'requested' | 'retry' | 'limited'> {
  const byNext = by === 'next';
  const autoPct = by === 'next' ? null : by.autoPct;
  const now = Date.now();
  const cleared = (recent.get(channel.id) ?? []).filter((t) => now - t < WINDOW_MS);
  const asked = (requested.get(channel.id) ?? []).filter((t) => now - t < WINDOW_MS);
  // The limits guard the bot's own loop; what the user asks for is neither held back nor counted.
  if (!byNext && (cleared.length >= MAX_PER_WINDOW || asked.length >= MAX_REQUESTS_PER_WINDOW)) {
    session.autoHandoffOff = true;
    await channel
      .send(
        `⚠️ 자동 인계가 한 시간에 ${cleared.length >= MAX_PER_WINDOW ? `${MAX_PER_WINDOW} 번` : `요청 ${MAX_REQUESTS_PER_WINDOW} 번`}을 넘어 ` +
          `이 세션에서는 끕니다. 무언가 되풀이되는지 확인하세요.`,
      )
      .catch(() => {});
    return 'limited';
  }
  const next = byNext ? (session.handoffNext ?? {}) : undefined;
  const why = autoPct === null ? '사용자 요청으로' : `ctx ${autoPct.toFixed(1)}% ≥ ${threshold}% 이고 쉬고 있어`;

  const name = session.sessionName!;
  const roots = handoffRootsFor(session.guildId, session.cwd);
  const latest = findLatestHandoff(roots, name);
  const work = latest?.kind === 'note' ? readWorkNote(latest.path) : null;
  if (latest && work?.open) {
    // A task over several sessions: one more entry in its work note, no new note.
    // No await between the read above and this send: nothing can slip in before the request.
    sessionManager.sendMessage(channel.id, buildWorkNotePrompt(name, latest.path, work.path, by));
    session.autoHandoff = {
      name,
      target: latest.path,
      kind: 'note',
      workNote: { path: work.path, size: work.size },
      next,
      sentAt: session.sentCount,
      resultsAt: session.resultCount,
    };
    session.handoffNext = undefined;
    if (!byNext) requested.set(channel.id, [...asked, now]);
    startTyping(channel);
    await channel
      .send(
        `🔁 ${label(byNext)}: ${why} **${name}** 인계를 요청했습니다. ` +
          `인계작업노트: \`${displayPath(work.path)}\`. 새 항목이 붙으면 비우고 새 세션으로 이어갑니다.`,
      )
      .catch(() => {});
    return 'requested';
  }

  const { root, kind, target } = planHandoff(session.guildId, session.cwd, name);
  if (fs.existsSync(target)) {
    // A handoff of this minute exists (never overwritten, and its note would pass for the new one): try in the next minute.
    if (!retries.has(channel.id)) {
      retries.set(
        channel.id,
        setTimeout(() => {
          retries.delete(channel.id);
          void runAutoHandoff(client, channel, session, autoPct, threshold);
        }, 61_000),
      );
    }
    return 'retry';
  }
  fs.mkdirSync(kind === 'note' ? root : target, { recursive: true });
  const previous = findLatestHandoff(roots, name, target);

  // No await between the check above and this send: nothing can slip in before the request.
  sessionManager.sendMessage(channel.id, buildHandoffPrompt(name, target, previous, kind, by));
  session.autoHandoff = { name, target, kind, next, sentAt: session.sentCount, resultsAt: session.resultCount };
  session.handoffNext = undefined;
  if (!byNext) requested.set(channel.id, [...asked, now]);
  startTyping(channel);
  await channel
    .send(
      `🔁 ${label(byNext)}: ${why} **${name}** 인계를 요청했습니다. ` +
        `${kind === 'note' ? '인계 노트' : '인계 폴더'}: \`${displayPath(target)}\`. 노트가 생기면 비우고 새 세션으로 이어갑니다.`,
    )
    .catch(() => {});
  return 'requested';
}

async function clearAndRestart(
  client: Client,
  channel: TextChannel,
  session: ActiveSession,
  pending: NonNullable<ActiveSession['autoHandoff']>,
): Promise<void> {
  const { name } = pending;
  // /a4d next asked while the request of an automatic handoff was on its way still counts.
  const next = pending.next ?? session.handoffNext;
  session.autoHandoff = undefined;
  session.handoffNext = undefined;
  const now = Date.now();
  if (!next) recent.set(channel.id, [...(recent.get(channel.id) ?? []).filter((t) => now - t < WINDOW_MS), now]);
  const { fresh } = await clearSession(channel, session, client);
  // With an open work note, or with the user's message, the start turn goes on with work, so its context
  // use says nothing about the cost of starting; the hourly limit alone guards against a loop then.
  const latest = findLatestHandoff(handoffRootsFor(fresh.guildId, fresh.cwd), name);
  const goesOn = latest?.kind === 'note' && !!readWorkNote(latest.path)?.open;
  fresh.autoHandoffFresh = !goesOn && !next?.message;
  // The lane's start goes in first, before any channel message gives the user a moment to type.
  const { content, notice } = prepareLaneMessage(fresh, `너는 ${name}` + (next?.message ? `\n${next.message}` : ''));
  sessionManager.sendMessage(channel.id, content);
  startTyping(channel);
  const said = next?.message ? ` 전한 말: ${next.message.length > 200 ? `${next.message.slice(0, 200)}…` : next.message}` : '';
  await channel
    .send(
      `🧹 ${label(!!next)}: \`${displayPath(pending.workNote?.path ?? pending.target)}\` 를 확인하고 컨텍스트를 비웠습니다. ` +
        `새 세션을 \`너는 ${name}\` 으로 시작했습니다.${said}`,
    )
    .catch(() => {});
  if (notice) await channel.send(notice).catch(() => {});
}
