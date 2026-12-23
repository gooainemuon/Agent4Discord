// Session lanes: a session named with "너는 <세션명>" hands its work over to the next session of the
// same name, in one of two forms:
//   note   — `YYYY-MM-DD-hhmm-<세션명>.md`, one new file per handoff in the project's .planning/handoff/
//            (the default; the convention of rules/handoff.md: inbox and work log live where the project says)
//   folder — `YYYY-MM-DD-hhmm-<세션명>/` with 인계 노트, 인박스 and 작업 로그 (a `dir` given to /a4d handoff)
// A task that takes several sessions keeps one note and one work note (`…-<세션명>-작업.md`, 인계작업노트):
// each session appends an entry to the work note instead of writing a new note (rules/handoff.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ActiveSession } from './sessionManager.js';
import { knownHandoffRoots, updateSessionNameInGuild } from './sessionStore.js';

/** Files inside a handoff folder. */
export const HANDOFF_FILES = {
  note: 'HANDOFF.md', // 인계 노트
  inbox: 'INBOX.md', // 인박스
  worklog: 'WORKLOG.md', // 작업 로그
} as const;

const FILE_LABELS: Record<keyof typeof HANDOFF_FILES, string> = {
  note: '인계 노트',
  inbox: '인박스',
  worklog: '작업 로그',
};

/**
 * Letters, digits, `.`, `_`, `-`; starts with a letter or digit, does not end with `.` (parseSessionName drops a
 * trailing `.` as punctuation, so such a name could not be given back with "너는 <세션명>"); fits a folder name.
 */
const NAME_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{N}._-]{0,58}[\p{L}\p{N}_-])?$/u;
const STAMP_PATTERN = /^(\d{4}-\d{2}-\d{2}-\d{4})-(.+)$/u;
const NOTE_PATTERN = /^(\d{4}-\d{2}-\d{2}-\d{4})-(.+)\.md$/u;

/** A work note is its handoff note's name with this before `.md`. */
export const WORK_NOTE_SUFFIX = '-작업';
/** A work note is closed by a `## 완료 YYYY-MM-DD` line; `## 완료한 것` and the like are ordinary headings. */
const WORK_NOTE_CLOSED = /^##[ \t]+완료[ \t]+\d{4}-\d{2}-\d{2}/mu;
/** Fenced code blocks, which may quote the closing line without closing anything. */
const CODE_FENCE = /^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gmu;

/** Whether a work note's text has its closing line (outside code blocks). */
export function workNoteClosed(text: string): boolean {
  return WORK_NOTE_CLOSED.test(text.replace(CODE_FENCE, ''));
}

/** The project's own handoff folder: the default root (made on the first handoff); handoffs there are notes. */
export const PROJECT_HANDOFF_DIR = path.join('.planning', 'handoff');

export function isValidSessionName(name: string): boolean {
  return NAME_PATTERN.test(name);
}

/**
 * The session name a message starting with "너는 <세션명>" assigns, or null. The name is the first
 * token after 너는; trailing clause punctuation (`.` `,` `:` `;`) is dropped so "너는 x. 이어서 해" works.
 */
export function parseSessionName(content: string): string | null {
  const m = /^\s*너는\s+(\S+)/u.exec(content);
  if (!m) return null;
  const name = m[1].replace(/[,.:;]+$/u, '');
  return isValidSessionName(name) ? name : null;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `YYYY-MM-DD-hhmm-<세션명>` in local time (add `.md` for a note). */
export function handoffFolderName(name: string, date: Date = new Date()): string {
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `${stamp}-${name}`;
}

/** `dir` as given by the user: `~` expanded, relative paths taken from `cwd`. */
export function resolveHandoffRoot(dir: string, cwd: string, homeDir: string = os.homedir()): string {
  const expanded = dir === '~' ? homeDir : dir.startsWith('~/') ? path.join(homeDir, dir.slice(2)) : dir;
  return path.resolve(cwd, expanded);
}

/**
 * Where to look for a session's handoffs, most preferred first: the remembered root for this cwd,
 * the project's .planning/handoff/, then cwd itself. The first one is where new ones go, so by default
 * that is .planning/handoff/, never the project root; cwd stays last only to find handoffs written there before.
 */
export function handoffRootsFor(guildId: string, cwd: string): string[] {
  return [...new Set([...knownHandoffRoots(guildId, cwd), path.join(cwd, PROJECT_HANDOFF_DIR), cwd])];
}

/** Whether handoffs in `root` are single note files rather than folders. */
export function usesHandoffNotes(root: string, cwd: string): boolean {
  if (path.resolve(root) === path.resolve(cwd, PROJECT_HANDOFF_DIR)) return true;
  try {
    return fs.readdirSync(root, { withFileTypes: true }).some((e) => e.isFile() && NOTE_PATTERN.test(e.name));
  } catch {
    return false;
  }
}

/** Where a new handoff of `name` goes: under `root` (default: the first of handoffRootsFor), a note file or a folder. */
export function planHandoff(
  guildId: string,
  cwd: string,
  name: string,
  root: string = handoffRootsFor(guildId, cwd)[0],
  date: Date = new Date(),
): { root: string; kind: Handoff['kind']; target: string } {
  const kind = usesHandoffNotes(root, cwd) ? 'note' : 'folder';
  return { root, kind, target: path.join(root, handoffFolderName(name, date) + (kind === 'note' ? '.md' : '')) };
}

/** Whether the session has written the handoff: the note file, or the folder's 인계 노트. Empty files do not count. */
export function handoffWritten(target: string, kind: Handoff['kind']): boolean {
  try {
    return fs.statSync(kind === 'note' ? target : path.join(target, HANDOFF_FILES.note)).size > 0;
  } catch {
    return false;
  }
}

/** The work note (인계작업노트) of a handoff note. */
export interface WorkNote {
  path: string;
  /** No `## 완료 YYYY-MM-DD` line yet: sessions go on with the task and append their entries here. */
  open: boolean;
  /** Bytes, to see later whether an entry was appended. */
  size: number;
}

export function workNotePath(notePath: string): string {
  return notePath.replace(/\.md$/u, '') + `${WORK_NOTE_SUFFIX}.md`;
}

/** The work note next to `notePath`, or null when there is none. */
export function readWorkNote(notePath: string): WorkNote | null {
  const file = workNotePath(notePath);
  try {
    const text = fs.readFileSync(file, 'utf8');
    // The size on disk, as workNoteGrew compares it (a decoded string's length differs for invalid UTF-8).
    return { path: file, open: !workNoteClosed(text), size: fs.statSync(file).size };
  } catch {
    return null;
  }
}

/** Whether something was appended to the work note since it was `size` bytes. */
export function workNoteGrew(file: string, size: number): boolean {
  try {
    return fs.statSync(file).size > size;
  } catch {
    return false;
  }
}

export type Handoff =
  | {
      kind: 'folder';
      path: string;
      /** The `YYYY-MM-DD-hhmm` prefix; sorts chronologically. */
      stamp: string;
      /** Which of the three files are present. */
      present: Record<keyof typeof HANDOFF_FILES, boolean>;
    }
  | { kind: 'note'; path: string; stamp: string };

/**
 * The newest handoff of `name` across `roots` (a `YYYY-MM-DD-hhmm-<name>` folder or `….md` note), or
 * null. Unreadable roots are skipped; a folder wins over a note with the same stamp.
 */
export function findLatestHandoff(roots: string[], name: string, exclude?: string): Handoff | null {
  const want = name.normalize('NFC');
  let best: { path: string; stamp: string; kind: Handoff['kind'] } | null = null;
  for (const root of roots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    const names = new Set(entries.map((e) => e.name.normalize('NFC')));
    for (const entry of entries) {
      const kind = entry.isDirectory() ? 'folder' : entry.isFile() ? 'note' : null;
      const m = kind && (kind === 'folder' ? STAMP_PATTERN : NOTE_PATTERN).exec(entry.name.normalize('NFC'));
      if (!m || m[2] !== want) continue;
      // `…-x-작업.md` next to `…-x.md` is lane x's work note, not a handoff of a lane named "x-작업".
      if (kind === 'note' && m[2].endsWith(WORK_NOTE_SUFFIX) && names.has(`${m[1]}-${m[2].slice(0, -WORK_NOTE_SUFFIX.length)}.md`)) continue;
      const full = path.join(root, entry.name);
      if (exclude && path.resolve(full) === path.resolve(exclude)) continue;
      if (!best || m[1] > best.stamp || (m[1] === best.stamp && kind === 'folder')) best = { path: full, stamp: m[1], kind: kind! };
    }
  }
  if (!best) return null;
  if (best.kind === 'note') return { kind: 'note', path: best.path, stamp: best.stamp };
  const dir = best.path;
  const present = Object.fromEntries(
    Object.entries(HANDOFF_FILES).map(([key, file]) => [key, fs.existsSync(path.join(dir, file))]),
  ) as Record<keyof typeof HANDOFF_FILES, boolean>;
  return { kind: 'folder', path: dir, stamp: best.stamp, present };
}

/** One line naming the previous handoff for the handoff request. */
function previousLine(previous: Handoff | null): string {
  if (!previous) return '이전 인계: 없음 (이 레인의 첫 인계다)';
  return previous.kind === 'note'
    ? `이전 인계 노트: ${previous.path} (남은 것, 돌고 있는 작업, 판정 대기를 이어받아라)`
    : `이전 인계 폴더: ${previous.path} (여기의 ${HANDOFF_FILES.inbox} 미처리 항목과 ${HANDOFF_FILES.worklog} 를 이어받아라)`;
}

const HANDOFF_DONE =
  `작성이 끝나면 사용자에게 쓴 기록의 경로를 한 줄로 한 번만 보고하고, 새 작업은 시작하지 마라. ` +
  `이 세션은 사용자가 /a4d clear 또는 /a4d close 로 정리한다.`;

const AUTO_HANDOFF_DONE =
  `작성이 끝나면 사용자에게 쓴 기록의 경로를 한 줄로 한 번만 보고하고, 새 작업은 시작하지 마라. ` +
  `이 턴이 끝나면 봇이 인계 기록(노트, 또는 인계작업노트의 새 항목)이 생긴 것을 확인하고 컨텍스트를 비운 뒤 새 세션을 "너는 <세션명>" 으로 시작한다. ` +
  `백그라운드 작업(Bash, 하위 에이전트)은 새로 띄우지 마라. 돌고 있으면 봇은 끝날 때까지 기다린다.`;

/**
 * Who asked for the handoff: the user with /a4d handoff (they clear the session themselves), the user with
 * /a4d next, or the bot at `autoPct` % context use. After the last two the bot clears and starts the lane again.
 */
export type HandoffBy = 'handoff' | 'next' | { autoPct: number };

function handoffHead(name: string, by: HandoffBy): string[] {
  const first =
    by === 'handoff'
      ? `[A4D handoff] 이 메시지는 사용자가 아니라 봇(/a4d handoff)이 보냈다.`
      : by === 'next'
        ? `[A4D handoff] 이 메시지는 사용자가 아니라 봇(/a4d next)이 보냈다. 사용자가 새 세션으로 넘기라고 했다.`
        : `[A4D auto handoff] 이 메시지는 사용자가 아니라 봇이 보냈다. 컨텍스트 사용이 ${by.autoPct.toFixed(1)}% 라 ` +
          `쉬는 틈에 자동으로 인계한다(사용자 설정).`;
  return [first, `세션명: ${name}`];
}

/** What a work note entry holds (rules/handoff.md). */
const WORK_NOTE_ENTRY =
  '`## YYYY-MM-DD HH:MM ~ HH:MM`(이 세션의 시작 ~ 종료 시각) 아래에 어디서부터 어디까지 했는지 / 유의점·주의점 / ' +
  '돌고 있는 작업(명령, 호스트, PID 또는 tmux, 로그 경로, 상태 확인 명령, 끝나면 할 일. 없으면 "없음") / ' +
  '판정 대기·답을 기다리는 질문 / 직전 대화에서 받은 지시 / 다음 세션 시작점';

/**
 * The bot's message to the session when the user runs /a4d handoff or /a4d next, or when the bot hands
 * off by itself (`by`). `target` is the folder (already made) or, for `kind: 'note'`, the note file the
 * session is to create.
 */
export function buildHandoffPrompt(
  name: string,
  target: string,
  previous: Handoff | null,
  kind: Handoff['kind'] = 'folder',
  by: HandoffBy = 'handoff',
): string {
  const head = handoffHead(name, by);
  const done = by === 'handoff' ? HANDOFF_DONE : AUTO_HANDOFF_DONE;
  if (kind === 'note') {
    return [
      ...head,
      `인계 노트: ${target} (아직 없다. 이 경로에 새 파일로 쓴다)`,
      previousLine(previous),
      '',
      `다음 세션이 "너는 ${name}"으로 시작하면 이 노트를 읽고 이어간다. 지금 바로 인계 노트를 작성하라.`,
      "- 프로젝트의 인계 규칙(CLAUDE.md 등)이나 시스템 프롬프트의 '인계 노트' 규칙이 있으면 그 형식을 따른다. 없으면: " +
        '목표 / 한 것 / 남은 것 / 막힌 것·결정 필요 / 주의 / 검증 방법, 그리고 돌고 있는 작업(명령, 호스트, PID 또는 tmux, ' +
        '로그 경로, 상태 확인 명령, 끝나면 할 일), 판정 대기, 받는 쪽이 먼저 읽을 것(인박스, 아침 할 일, 작업로그 경로).',
      '- 새 파일만 만든다. 이미 있는 노트는 고치지 않는다.',
      '- 백그라운드 감시는 이 세션이 끝나면 같이 꺼지므로 다시 띄우는 방법을 적어라(봇이 감시하는 인박스는 제외).',
      '- 답을 기다리는 질문과 직전 대화에서 받은 지시가 있으면 적는다(다음 세션이 시작 보고 끝에 다시 묻는다).',
      '- 사용자가 시킨 작업이 끝나지 않은 채 진행 중이면(여러 세션에 걸치는 작업): 노트에 사용자 지시 원문 / 목표 / ' +
        `끝나는 지점 / 지킬 판정 / 한 세션 단위를 적고, 짝 파일 ${workNotePath(target)} (인계작업노트)를 만들어 첫 항목을 쓴다. ` +
        `항목은 ${WORK_NOTE_ENTRY}. ` +
        '끝나는 지점은 사용자가 말한 것만 `[사용자 MM-DD 원문] "…"` 으로 적는다. 사용자가 끝을 말하지 않았으면 `[판단]` 으로 제안만 적는다' +
        '(그러면 다음 세션은 이어 하지 않고 끝나는 지점을 묻는다). 사용자 원문이면 다음 세션은 그 끝나는 지점까지 이어 한다. ' +
        '그런 작업이 없으면 인계작업노트를 만들지 않는다(다음 세션은 보고만 한다). 세션이 혼자 판단해 붙인 일은 이어 할 일로 적지 않는다.',
      '- 작업로그가 있으면 프로젝트 규칙대로 이번 세션에서 한 일을 추가한다.',
      '',
      done,
    ].join('\n');
  }
  return [
    ...head,
    `인계 폴더: ${target} (이미 만들어져 있다)`,
    previousLine(previous),
    '',
    `다음 세션이 "너는 ${name}"으로 시작하면 이 폴더의 세 파일을 읽고 이어간다. 지금 바로 세 파일을 작성하라.`,
    `1. ${HANDOFF_FILES.note} (인계 노트): 목표, 현재 상태, 결정 사항과 이유, 진행 중이거나 막힌 일, 다음 세션이 바로 할 일, 참고할 파일과 명령. ` +
      `백그라운드 감시(Monitor 등)는 이 세션이 끝나면 같이 꺼지므로 다시 띄우는 방법을 적어라.`,
    `2. ${HANDOFF_FILES.inbox} (인박스): 다른 세션이나 사람이 이 레인에 남긴 메시지 중 아직 처리하지 않은 것. ` +
      `이전 인계 폴더가 있으면 그곳의 미처리 항목을 옮겨 적어라. 없으면 "비어 있음"이라고 적어라.`,
    `3. ${HANDOFF_FILES.worklog} (작업 로그): 이전 작업 로그를 이어서, 이번 세션에서 한 일을 날짜와 시간과 함께 추가하라.`,
    '',
    done,
  ].join('\n');
}

/**
 * The bot's handoff request when the lane's newest note has an open work note: the session appends an
 * entry to the work note instead of writing a new note (one note and one work note per task).
 */
export function buildWorkNotePrompt(name: string, notePath: string, workNote: string, by: HandoffBy = 'handoff'): string {
  return [
    ...handoffHead(name, by),
    `인계 노트: ${notePath} (이 작업의 인계 노트다. 고치지 않는다)`,
    `인계작업노트: ${workNote} (열려 있다. 맨 아래에 이번 세션 항목을 덧붙인다)`,
    '',
    `다음 세션이 "너는 ${name}"으로 시작하면 인계 노트와 인계작업노트의 마지막 항목만 읽고 이어간다. 지금 바로 항목을 덧붙여라.`,
    `- 항목: ${WORK_NOTE_ENTRY}.`,
    '- 다음 세션은 이 항목 하나만 읽는다. 앞 항목에만 있고 아직 유효한 것은 이 항목에 다시 적는다.',
    '- 덧붙이기만 한다. 앞 항목과 인계 노트는 고치지 않는다. 새 인계 노트는 만들지 않는다.',
    "- 인계 노트의 '끝나는 지점'에 이미 닿았으면 항목 뒤에 `## 완료 YYYY-MM-DD HH:MM` 과 결과를 적어 닫는다(다음 세션은 보고만 한다).",
    '- 사용자가 이 작업을 멈추거나 다른 일로 바꾸라고 했으면 항목 뒤에 `## 완료 YYYY-MM-DD HH:MM (중단: [사용자 MM-DD 원문] "…")` 로 닫는다.',
    '- 항목 안에는 `## 완료…` 꼴의 소제목을 쓰지 않는다(`## 완료 YYYY-MM-DD` 줄이 닫힘 표시다).',
    '- 백그라운드 감시는 이 세션이 끝나면 같이 꺼지므로 다시 띄우는 방법을 적어라(봇이 감시하는 인박스는 제외).',
    '- 작업로그가 있으면 프로젝트 규칙대로 이번 세션에서 한 일을 추가한다.',
    '',
    by === 'handoff' ? HANDOFF_DONE : AUTO_HANDOFF_DONE,
  ].join('\n');
}

/** The bot's message when a handoff is due (threshold passed, or /a4d next) while background tasks still run. */
export function buildWindDownPrompt(by: Exclude<HandoffBy, 'handoff'>): string {
  return [
    `[A4D wind-down] 이 메시지는 사용자가 아니라 봇이 보냈다. ` +
      (by === 'next'
        ? '사용자가 /a4d next 로 새 세션으로 넘기라고 해서 정리 모드다.'
        : `컨텍스트 사용이 ${by.autoPct.toFixed(1)}% 라 정리 모드다(사용자 설정).`),
    '- 새 서브에이전트·백그라운드 작업을 띄우지 마라. 돌고 있는 것은 끝까지 두고, 끝나면 그 결과로 하던 단위만 마무리한다.',
    '- 새 일(다음 단위)은 시작하지 않는다. 남은 일은 인계 때 적는다.',
    '- 돌고 있는 작업이 모두 끝나고 턴이 끝나면 봇이 인계를 요청하고, 기록을 확인한 뒤 새 세션으로 넘긴다.',
    '이 메시지에는 한 줄로만 답하라.',
  ].join('\n');
}

/** The last steps of the start procedure: report only, or go on to the task's end point when a work note is open. */
const START_REPORT_ONLY =
  '보고만 하고 멈춘다. 다음 할 일은 시작하지 않고, 사용자가 시키면 시작한다. ' +
  '아래 사용자 메시지의 `너는 <세션명>` 다음 줄은 사용자 지시다(사용자가 직접 쳤든 /a4d next 로 봇이 전했든). 있으면 보고 뒤에 그것을 한다.';

/** Instructions prepended to the first user message of a session named with "너는 <세션명>". */
export function buildStartPrompt(
  name: string,
  found: Handoff | null,
  roots: string[],
  userContent: string,
  workNote: WorkNote | null = null,
): string {
  const header = `[A4D session start] 이 세션의 이름은 "${name}"이다 (봇이 "너는 ${name}" 메시지에서 인식했다). 이 안내는 봇이 붙였다.`;
  let body: string;
  if (found?.kind === 'note') {
    const steps = [
      `인계 노트 ${found.path} 를 읽는다. 이미 있는 노트는 고치지 않는다.`,
      ...(workNote
        ? [
            `인계작업노트 ${workNote.path} 의 마지막 항목(맨 아래 \`## \` 항목)만 읽는다. 앞 항목은 읽지 않는다. ` +
              '돌고 있는 작업·판정 대기·다음 세션 시작점은 이 항목이 인계 노트보다 우선한다.',
          ]
        : []),
      "노트의 '받는 쪽이 먼저 읽을 것'(인박스, 아침 할 일, 작업로그)을 읽고 인박스 미처리 항목을 확인한다.",
      "노트의 '돌고 있는 작업'은 상태 확인 명령으로 직접 확인한다. 확인하기 전에는 돌고 있다고 보고하지 않는다.",
      `작업로그가 있으면 \`## HH:MM 이어받음 (${found.path})\` 을 남긴다.`,
      '사용자에게 보고한다: 현재 상태 요약, 인박스 미처리 항목, 마지막 작업, 다음에 할 일. ' +
        '답을 기다리는 질문이나 직전 대화에서 받은 지시가 적혀 있으면 보고 끝에 다시 묻는다(노트는 고치지 않는다). ' +
        '인계 노트에 다시 띄우라고 적힌 백그라운드 작업이 있으면 보고한 뒤 띄운다.',
      workNote?.open
        ? "인계 노트의 '끝나는 지점'이 `[사용자 MM-DD 원문]` 이면, 보고한 뒤 그 끝나는 지점까지 이어서 한다(마지막 항목의 '다음 세션 시작점'부터). " +
          '그 밖의 새 일은 시작하지 않는다. 닿으면 인계작업노트 맨 아래에 `## 완료 YYYY-MM-DD HH:MM` 과 결과를 적고 보고한 뒤 멈춘다. ' +
          "끝나는 지점이 `[판단]` 이거나 없으면 이어 하지 않고, 보고 끝에 끝나는 지점을 사용자에게 묻고 멈춘다. " +
          '아래 사용자 메시지의 `너는 <세션명>` 다음 줄에 사용자 지시가 있으면 그것을 먼저 한다' +
          '(작업을 멈추거나 바꾸라는 지시면 인계작업노트를 `## 완료 YYYY-MM-DD HH:MM (중단: [사용자 MM-DD 원문] "…")` 로 닫는다).'
        : START_REPORT_ONLY,
    ];
    body = [
      `인계 노트: ${found.path}`,
      ...(workNote ? [`인계작업노트: ${workNote.path} (${workNote.open ? '열려 있다' : '완료로 닫혔다'})`] : []),
      '시작 절차를 먼저 수행하라(프로젝트의 인계 규칙이 있으면 그것을 따른다):',
      ...steps.map((step, i) => `${i + 1}. ${step}`),
      '보고를 마친 뒤 아래 사용자 메시지를 처리한다.',
    ].join('\n');
  } else if (found) {
    const missing = (Object.keys(HANDOFF_FILES) as (keyof typeof HANDOFF_FILES)[])
      .filter((k) => !found.present[k])
      .map((k) => `${FILE_LABELS[k]}(${HANDOFF_FILES[k]})`);
    body = [
      `인계 폴더: ${found.path}`,
      '시작 절차를 먼저 수행하라:',
      `1. 인계 노트 ${path.join(found.path, HANDOFF_FILES.note)} 를 읽는다.`,
      `2. 인박스 ${path.join(found.path, HANDOFF_FILES.inbox)} 를 읽고 미처리 항목을 확인한다.`,
      `3. 작업 로그 ${path.join(found.path, HANDOFF_FILES.worklog)} 를 읽고 마지막 작업을 확인한다.`,
      '4. 사용자에게 보고한다: 현재 상태 요약, 인박스 미처리 항목, 마지막 작업, 다음에 할 일. ' +
        '답을 기다리는 질문이나 직전 대화에서 받은 지시가 적혀 있으면 보고 끝에 다시 묻는다. ' +
        '인계 노트에 다시 띄우라고 적힌 백그라운드 작업이 있으면 보고한 뒤 띄운다.',
      `5. ${START_REPORT_ONLY}`,
      ...(missing.length ? [`없는 파일: ${missing.join(', ')}. 없다고 보고하고 있는 파일만 읽는다.`] : []),
      '보고를 마친 뒤 아래 사용자 메시지를 처리한다.',
    ].join('\n');
  } else {
    body =
      `인계(YYYY-MM-DD-hhmm-${name} 폴더나 .md 노트)를 ${roots.join(', ')} 에서 찾지 못했다. ` +
      '이 레인은 새로 시작한다는 것을 사용자에게 한 줄로 알리고 아래 사용자 메시지를 처리한다. ' +
      '나중에 사용자가 /a4d handoff 를 실행하면 인계가 만들어진다.';
  }
  return `${header}\n${body}\n---\n${userContent}`;
}

export interface PreparedMessage {
  /** What goes to the session: the user's text, with the start procedure in front when a name was set. */
  content: string;
  /** One line for the channel when a session name was just recognised. */
  notice?: string;
}

/**
 * Recognise "너는 <세션명>" on a session that has no name yet: record the name, look up the newest
 * handoff (folder or note) for it and prepend the start procedure. Any other message passes through unchanged.
 */
export function prepareSessionMessage(session: ActiveSession, content: string): PreparedMessage {
  if (session.sessionName) return { content };
  const name = parseSessionName(content);
  if (!name) return { content };

  session.sessionName = name;
  try {
    updateSessionNameInGuild(session.guildId, session.channelId, name);
  } catch (err) {
    console.error('[handoff] Failed to persist session name:', err);
  }

  const roots = handoffRootsFor(session.guildId, session.cwd);
  const found = findLatestHandoff(roots, name);
  const workNote = found?.kind === 'note' ? readWorkNote(found.path) : null;
  const notice = !found
    ? `🏷️ 세션명 **${name}** 등록. 인계가 없어 새 레인으로 시작합니다. \`/a4d handoff\` 로 인계를 만들 수 있습니다.`
    : found.kind === 'note'
      ? `🏷️ 세션명 **${name}** 등록. 인계 노트 \`${found.path}\` 를 읽고 보고하도록 시작 절차를 보냈습니다.` +
        (workNote?.open ? ` 인계작업노트 \`${workNote.path}\` 가 열려 있어, 끝나는 지점이 사용자 원문이면 보고 뒤 거기까지 이어 합니다.` : '')
      : `🏷️ 세션명 **${name}** 등록. 인계 폴더 \`${found.path}\` 의 인계 노트·인박스·작업 로그를 읽고 보고하도록 시작 절차를 보냈습니다.`;
  return { content: buildStartPrompt(name, found, roots, content, workNote), notice };
}
