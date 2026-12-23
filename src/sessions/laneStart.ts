import type { ActiveSession } from './sessionManager.js';
import { prepareSessionMessage } from './handoff.js';
import { updateSessionNameInGuild } from './sessionStore.js';
import { inboxWatchNote, startInboxWatch } from './inboxWatch.js';
import { rosterWarning } from './roster.js';
import { readRoster } from './inboxConfig.js';

export interface LaneMessage {
  /** What goes to the session. */
  content: string;
  /** Lines for the channel when the message just named the session. */
  notice?: string;
}

/**
 * A message on its way to a session: "너는 <세션명>" on an unnamed session names it, prepends the
 * handoff start procedure and starts the lane's inbox watch (if the project has inbox rules,
 * .claude/a4d-inbox.json). Used for the user's messages and for the automatic handoff's new session.
 */
export function prepareLaneMessage(session: ActiveSession, text: string): LaneMessage {
  const prepared = prepareSessionMessage(session, text);
  if (!prepared.notice) return { content: prepared.content };
  const watch = startInboxWatch(session);
  const content = watch.ok ? `${inboxWatchNote(watch.dir)}\n${prepared.content}` : prepared.content;
  const watchLine = watch.ok ? `\n📬 인박스 감시 시작: \`${watch.dir}\`` : '';
  const warning = session.sessionName ? rosterWarning(readRoster(session.cwd), session.sessionName) : null;
  const rosterLine = warning ? `\n${warning}` : '';
  return { content, notice: prepared.notice + watchLine + rosterLine };
}

/** Name a session from a command's `name` option (/a4d handoff, /a4d next): persist it and follow the lane's inbox rule. */
export function nameLane(session: ActiveSession, name: string): void {
  if (session.sessionName === name) return;
  session.sessionName = name;
  try {
    updateSessionNameInGuild(session.guildId, session.channelId, name);
  } catch (err) {
    console.error('[handoff] Failed to persist session name:', err);
  }
  startInboxWatch(session);
}
