import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let home: string;
let proj: string;
const realHome = process.env.HOME;
const GUILD = 'g1';

function writeGuild(extra: Record<string, unknown> = {}): void {
  const dir = nodePath.join(home, '.agent4discord', 'guilds');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    nodePath.join(dir, `${GUILD}.json`),
    JSON.stringify({ guildId: GUILD, activeSessions: { c1: { sessionId: 's1', cwd: proj, createdAt: '', userId: 'u1' } }, ...extra }),
  );
}

function readGuild(): any {
  return JSON.parse(fs.readFileSync(nodePath.join(home, '.agent4discord', 'guilds', `${GUILD}.json`), 'utf8'));
}

function mkHandoff(root: string, folder: string, files: string[] = []): string {
  const dir = nodePath.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) fs.writeFileSync(nodePath.join(dir, f), '#');
  return dir;
}

beforeEach(() => {
  home = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'a4d-handoff-'));
  proj = nodePath.join(home, 'proj');
  fs.mkdirSync(proj);
  process.env.HOME = home;
  vi.resetModules(); // CONFIG_DIR is computed from the home directory at import time
});

afterEach(() => {
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
});

const load = () => import('./handoff.js');

describe('parseSessionName', () => {
  it('takes the first token after 너는', async () => {
    const { parseSessionName } = await load();
    expect(parseSessionName('너는 증류-모델생성')).toBe('증류-모델생성');
    expect(parseSessionName('  너는   lane_2.0\n어제 하던 거 이어서')).toBe('lane_2.0');
    expect(parseSessionName('너는 증류-모델생성. 이어서 해')).toBe('증류-모델생성');
  });

  it('rejects other messages and names that cannot be a folder', async () => {
    const { parseSessionName } = await load();
    expect(parseSessionName('안녕 너는 x')).toBeNull();
    expect(parseSessionName('너는 누구야?')).toBeNull();
    expect(parseSessionName('너는 a/b')).toBeNull();
    expect(parseSessionName('너는 -x')).toBeNull();
    expect(parseSessionName('너는')).toBeNull();
    expect(parseSessionName('')).toBeNull();
  });
});

describe('handoffFolderName / resolveHandoffRoot', () => {
  it('formats YYYY-MM-DD-hhmm-<name> in local time', async () => {
    const { handoffFolderName } = await load();
    expect(handoffFolderName('증류-모델생성', new Date(2026, 9, 19, 20, 13))).toBe('2026-10-19-2013-증류-모델생성');
    expect(handoffFolderName('x', new Date(2026, 0, 2, 3, 4))).toBe('2026-01-02-0304-x');
  });

  it('resolves relative dirs against cwd and expands ~', async () => {
    const { resolveHandoffRoot } = await load();
    expect(resolveHandoffRoot('.planning/handoff', '/w', '/h')).toBe('/w/.planning/handoff');
    expect(resolveHandoffRoot('~/notes', '/w', '/h')).toBe('/h/notes');
    expect(resolveHandoffRoot('/abs', '/w', '/h')).toBe('/abs');
  });
});

describe('findLatestHandoff', () => {
  it('returns the newest folder of that name across roots and reports which files exist', async () => {
    const { findLatestHandoff, HANDOFF_FILES } = await load();
    const other = nodePath.join(home, 'other');
    mkHandoff(proj, '2026-10-18-0900-lane', [HANDOFF_FILES.note]);
    const newest = mkHandoff(other, '2026-10-19-2013-lane', [HANDOFF_FILES.note, HANDOFF_FILES.inbox]);
    mkHandoff(proj, '2026-10-20-0000-otherlane');
    fs.writeFileSync(nodePath.join(proj, '2026-10-21-0000-lane'), 'a file, not a folder');

    const found = findLatestHandoff([proj, other, nodePath.join(home, 'missing')], 'lane');
    expect(found?.kind).toBe('folder');
    expect(found?.path).toBe(newest);
    expect(found?.stamp).toBe('2026-10-19-2013');
    expect(found?.kind === 'folder' && found.present).toEqual({ note: true, inbox: true, worklog: false });
  });

  it('also finds note files (YYYY-MM-DD-hhmm-<name>.md), newest stamp first', async () => {
    const { findLatestHandoff } = await load();
    const root = nodePath.join(proj, '.planning', 'handoff');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(nodePath.join(root, '2026-10-19-1836-증류-데이터셋.md'), '#');
    const newest = nodePath.join(root, '2026-10-19-2012-증류-데이터셋.md');
    fs.writeFileSync(newest, '#');
    fs.writeFileSync(nodePath.join(root, '2026-10-20-0900-증류-총괄.md'), '#');
    fs.writeFileSync(nodePath.join(root, '2026-10-21-0900-데이터셋.md'), '#'); // another lane name
    mkHandoff(proj, '2026-10-18-0900-증류-데이터셋');

    expect(findLatestHandoff([root, proj], '증류-데이터셋')).toEqual({ kind: 'note', path: newest, stamp: '2026-10-19-2012' });
    expect(findLatestHandoff([root], '증류-데이터셋'.normalize('NFD'))?.path).toBe(newest);
    expect(findLatestHandoff([root], '증류-데이터셋', newest)?.stamp).toBe('2026-10-19-1836');
  });

  it('skips the excluded folder and returns null when nothing matches', async () => {
    const { findLatestHandoff } = await load();
    const only = mkHandoff(proj, '2026-10-19-2013-lane');
    expect(findLatestHandoff([proj], 'lane', only)).toBeNull();
    expect(findLatestHandoff([proj], 'nope')).toBeNull();
  });
});

describe('handoffRootsFor / usesHandoffNotes', () => {
  it("puts the project's .planning/handoff/ after a remembered root and before the directory", async () => {
    writeGuild();
    const { handoffRootsFor, usesHandoffNotes } = await load();
    const project = nodePath.join(proj, '.planning', 'handoff');
    // New handoffs go to .planning/handoff/ even before it exists; the directory is only searched.
    expect(handoffRootsFor(GUILD, proj)).toEqual([project, proj]);
    fs.mkdirSync(project, { recursive: true });
    expect(handoffRootsFor(GUILD, proj)).toEqual([project, proj]);
    expect(usesHandoffNotes(project, proj)).toBe(true);
    expect(usesHandoffNotes(proj, proj)).toBe(false);

    const other = nodePath.join(home, 'notes');
    fs.mkdirSync(other);
    expect(usesHandoffNotes(other, proj)).toBe(false);
    fs.writeFileSync(nodePath.join(other, '2026-10-19-2012-lane.md'), '#');
    expect(usesHandoffNotes(other, proj)).toBe(true);
  });
});

describe('prepareSessionMessage', () => {
  function session(sessionName?: string) {
    return { guildId: GUILD, channelId: 'c1', cwd: proj, sessionName } as any;
  }

  it('names the session once, persists it and prepends the start procedure with the folder paths', async () => {
    writeGuild();
    const { prepareSessionMessage, HANDOFF_FILES } = await load();
    const dir = mkHandoff(proj, '2026-10-19-2013-lane', [HANDOFF_FILES.note, HANDOFF_FILES.worklog]);
    const s = session();

    const first = prepareSessionMessage(s, '너는 lane\n어제 하던 거 이어서');
    expect(s.sessionName).toBe('lane');
    expect(readGuild().activeSessions.c1.sessionName).toBe('lane');
    expect(first.notice).toContain('lane');
    expect(first.notice).toContain(dir);
    expect(first.content).toContain(nodePath.join(dir, HANDOFF_FILES.note));
    expect(first.content).toContain(nodePath.join(dir, HANDOFF_FILES.inbox));
    expect(first.content).toContain('없는 파일: 인박스(INBOX.md)');
    expect(first.content.endsWith('---\n너는 lane\n어제 하던 거 이어서')).toBe(true);

    const second = prepareSessionMessage(s, '너는 other');
    expect(second).toEqual({ content: '너는 other' });
    expect(s.sessionName).toBe('lane');
  });

  it('looks in the remembered handoff root for this directory first', async () => {
    const root = nodePath.join(home, 'planning');
    writeGuild({ handoffRoots: { [proj]: root } });
    const { prepareSessionMessage } = await load();
    mkHandoff(proj, '2026-10-18-0900-lane');
    const newest = mkHandoff(root, '2026-10-19-2013-lane');
    const out = prepareSessionMessage(session(), '너는 lane');
    expect(out.content).toContain(`인계 폴더: ${newest}`);
  });

  it('starts from the newest note in .planning/handoff/', async () => {
    writeGuild();
    const { prepareSessionMessage } = await load();
    const root = nodePath.join(proj, '.planning', 'handoff');
    fs.mkdirSync(root, { recursive: true });
    const note = nodePath.join(root, '2026-10-19-2012-증류-데이터셋.md');
    fs.writeFileSync(note, '#');
    const out = prepareSessionMessage(session(), '너는 증류-데이터셋');
    expect(out.notice).toContain(`인계 노트 \`${note}\``);
    expect(out.content).toContain(`인계 노트: ${note}`);
    expect(out.content).toContain('받는 쪽이 먼저 읽을 것');
    expect(out.content).toContain(`## HH:MM 이어받음 (${note})`);
    expect(out.content).not.toContain('INBOX.md');
  });

  it('starts a new lane when no folder exists and passes other messages through', async () => {
    writeGuild();
    const { prepareSessionMessage } = await load();
    const s = session();
    const out = prepareSessionMessage(s, '너는 fresh');
    expect(s.sessionName).toBe('fresh');
    expect(out.notice).toContain('새 레인');
    expect(out.content).toContain('찾지 못했다');
    expect(out.content).toContain(proj);

    expect(prepareSessionMessage(session(), '그냥 질문')).toEqual({ content: '그냥 질문' });
    expect(prepareSessionMessage(session(), '')).toEqual({ content: '' });
  });
});

describe('buildHandoffPrompt', () => {
  it('names the folder, the three files and the previous folder', async () => {
    const { buildHandoffPrompt, HANDOFF_FILES } = await load();
    const prev = { kind: 'folder' as const, path: '/p/2026-10-18-0900-lane', stamp: '2026-10-18-0900', present: { note: true, inbox: true, worklog: true } };
    const text = buildHandoffPrompt('lane', '/p/2026-10-19-2013-lane', prev);
    expect(text).toContain('/p/2026-10-19-2013-lane');
    expect(text).toContain('이전 인계 폴더: /p/2026-10-18-0900-lane');
    for (const f of Object.values(HANDOFF_FILES)) expect(text).toContain(f);
    expect(buildHandoffPrompt('lane', '/p/x', null)).toContain('첫 인계');
  });

  it('asks for one new note file in note form', async () => {
    const { buildHandoffPrompt } = await load();
    const prev = { kind: 'note' as const, path: '/p/.planning/handoff/2026-10-18-0900-lane.md', stamp: '2026-10-18-0900' };
    const text = buildHandoffPrompt('lane', '/p/.planning/handoff/2026-10-19-2013-lane.md', prev, 'note');
    expect(text).toContain('인계 노트: /p/.planning/handoff/2026-10-19-2013-lane.md (아직 없다');
    expect(text).toContain('이전 인계 노트: /p/.planning/handoff/2026-10-18-0900-lane.md');
    expect(text).toContain('이미 있는 노트는 고치지 않는다');
    expect(text).not.toContain('INBOX.md');
  });
});

describe('work notes', () => {
  it('pairs a note with `…-작업.md`, open until a 완료 heading, and sees appended entries', async () => {
    const { workNotePath, readWorkNote, workNoteGrew } = await load();
    const note = nodePath.join(proj, '2026-12-23-1210-lane.md');
    const work = nodePath.join(proj, '2026-12-23-1210-lane-작업.md');
    expect(workNotePath(note)).toBe(work);
    expect(readWorkNote(note)).toBeNull();
    fs.writeFileSync(work, '## 2026-12-23 12:10 ~ 13:00\n완료한 것: 1회\n'); // 완료 inside a line does not close it
    const open = readWorkNote(note)!;
    expect(open).toEqual({ path: work, open: true, size: fs.statSync(work).size });
    expect(workNoteGrew(work, open.size)).toBe(false);
    fs.appendFileSync(work, '## 완료 2026-12-23 15:00\n');
    expect(workNoteGrew(work, open.size)).toBe(true);
    expect(readWorkNote(note)!.open).toBe(false);
    expect(workNoteGrew(nodePath.join(proj, 'missing.md'), 0)).toBe(false);
  });

  it('is never taken for a handoff note, also not for a lane named "<lane>-작업"', async () => {
    const { findLatestHandoff } = await load();
    const note = nodePath.join(proj, '2026-12-23-1210-lane.md');
    fs.writeFileSync(note, '#');
    fs.writeFileSync(nodePath.join(proj, '2026-12-23-1210-lane-작업.md'), '#');
    expect(findLatestHandoff([proj], 'lane')?.path).toBe(note);
    expect(findLatestHandoff([proj], 'lane-작업')).toBeNull();
    const own = nodePath.join(proj, '2026-12-23-1300-lane-작업.md'); // a note of that lane: no `…-1300-lane.md` beside it
    fs.writeFileSync(own, '#');
    expect(findLatestHandoff([proj], 'lane-작업')?.path).toBe(own);
  });

  it('the start procedure reads the last entry and goes on to the end point only while the work note is open', async () => {
    const { buildStartPrompt } = await load();
    const found = { kind: 'note' as const, path: '/p/2026-12-23-1210-lane.md', stamp: '2026-12-23-1210' };
    const work = { path: '/p/2026-12-23-1210-lane-작업.md', open: true, size: 10 };
    const open = buildStartPrompt('lane', found, ['/p'], '너는 lane', work);
    expect(open).toContain(`인계작업노트: ${work.path} (열려 있다)`);
    expect(open).toContain('마지막 항목');
    expect(open).toContain("'끝나는 지점'이 `[사용자 MM-DD 원문]` 이면, 보고한 뒤 그 끝나는 지점까지 이어서 한다");
    expect(open).toContain('`[판단]` 이거나 없으면 이어 하지 않고');
    expect(open).toContain('다음 줄에 사용자 지시가 있으면 그것을 먼저 한다');
    expect(open).not.toContain('보고만 하고 멈춘다');
    expect(open).toMatch(/\n7\. 인계 노트의 '끝나는 지점'이/u);

    const closed = buildStartPrompt('lane', found, ['/p'], '너는 lane', { ...work, open: false });
    expect(closed).toContain('(완료로 닫혔다)');
    expect(closed).toContain('보고만 하고 멈춘다');
    expect(closed).not.toContain('까지 이어서 한다');

    const plain = buildStartPrompt('lane', found, ['/p'], '너는 lane');
    expect(plain).not.toContain('인계작업노트');
    expect(plain).toMatch(/\n6\. 보고만 하고 멈춘다/u);
    expect(plain.endsWith('---\n너는 lane')).toBe(true);
  });

  it('a named session with an open work note is told both files', async () => {
    writeGuild();
    const { prepareSessionMessage } = await load();
    const root = nodePath.join(proj, '.planning', 'handoff');
    fs.mkdirSync(root, { recursive: true });
    const note = nodePath.join(root, '2026-12-23-1210-lane.md');
    const work = nodePath.join(root, '2026-12-23-1210-lane-작업.md');
    fs.writeFileSync(note, '#');
    fs.writeFileSync(work, '## 2026-12-23 12:10 ~ 13:00\n');
    const out = prepareSessionMessage({ guildId: GUILD, channelId: 'c1', cwd: proj } as any, '너는 lane');
    expect(out.content).toContain(`인계 노트: ${note}`);
    expect(out.content).toContain(`인계작업노트: ${work} (열려 있다)`);
    expect(out.notice).toContain(work);
  });

  it('the handoff request asks for an entry, and a new note names where its work note would go', async () => {
    const { buildWorkNotePrompt, buildHandoffPrompt, buildWindDownPrompt } = await load();
    const entry = buildWorkNotePrompt('lane', '/p/a-lane.md', '/p/a-lane-작업.md', { autoPct: 26 });
    expect(entry).toContain('[A4D auto handoff]');
    expect(entry).toContain('인계작업노트: /p/a-lane-작업.md');
    expect(entry).toContain('새 인계 노트는 만들지 않는다');
    expect(entry).toContain('## 완료');
    expect(buildWorkNotePrompt('lane', '/p/a-lane.md', '/p/a-lane-작업.md')).toContain('/a4d clear 또는 /a4d close');
    const note = buildHandoffPrompt('lane', '/p/.planning/handoff/x-lane.md', null, 'note', { autoPct: 26 });
    expect(note).toContain('/p/.planning/handoff/x-lane-작업.md');
    expect(note).toContain('끝나는 지점');
    expect(buildWindDownPrompt({ autoPct: 25.44 })).toContain('[A4D wind-down]');
    expect(buildWindDownPrompt({ autoPct: 25.44 })).toContain('25.4%');
    expect(buildWindDownPrompt('next')).toContain('/a4d next');
  });

  it('a handoff asked with /a4d next says so and that the bot clears and restarts', async () => {
    const { buildHandoffPrompt, buildWorkNotePrompt } = await load();
    for (const text of [
      buildHandoffPrompt('lane', '/p/.planning/handoff/x-lane.md', null, 'note', 'next'),
      buildWorkNotePrompt('lane', '/p/a-lane.md', '/p/a-lane-작업.md', 'next'),
    ]) {
      expect(text).toContain('[A4D handoff]');
      expect(text).toContain('(/a4d next)');
      expect(text).toContain('새 세션을 "너는 <세션명>" 으로 시작한다');
      expect(text).not.toContain('/a4d clear 또는 /a4d close');
    }
  });
});

describe('planHandoff / handoffWritten (automatic handoff)', () => {
  it('plans a note in .planning/handoff/ and sees it only once it has content', async () => {
    writeGuild();
    const { planHandoff, handoffWritten } = await load();
    const plan = planHandoff(GUILD, proj, 'lane', undefined, new Date(2026, 11, 22, 20, 50));
    expect(plan.kind).toBe('note');
    expect(plan.target).toBe(nodePath.join(proj, '.planning', 'handoff', '2026-12-22-2050-lane.md'));
    expect(handoffWritten(plan.target, 'note')).toBe(false);
    fs.mkdirSync(plan.root, { recursive: true });
    fs.writeFileSync(plan.target, '');
    expect(handoffWritten(plan.target, 'note')).toBe(false); // empty: not written yet
    fs.writeFileSync(plan.target, '# 인계');
    expect(handoffWritten(plan.target, 'note')).toBe(true);
  });

  it('plans a folder elsewhere and looks for its 인계 노트', async () => {
    writeGuild();
    const { planHandoff, handoffWritten, HANDOFF_FILES } = await load();
    const root = nodePath.join(home, 'notes');
    const plan = planHandoff(GUILD, proj, 'lane', root, new Date(2026, 11, 22, 20, 50));
    expect(plan).toEqual({ root, kind: 'folder', target: nodePath.join(root, '2026-12-22-2050-lane') });
    fs.mkdirSync(plan.target, { recursive: true });
    expect(handoffWritten(plan.target, 'folder')).toBe(false);
    fs.writeFileSync(nodePath.join(plan.target, HANDOFF_FILES.note), '# 인계');
    expect(handoffWritten(plan.target, 'folder')).toBe(true);
  });
});

describe('buildHandoffPrompt (automatic)', () => {
  it('says the bot started it and will clear and restart, and keeps the manual text otherwise', async () => {
    const { buildHandoffPrompt } = await load();
    const auto = buildHandoffPrompt('lane', '/p/.planning/handoff/x-lane.md', null, 'note', { autoPct: 41.25 });
    expect(auto).toContain('[A4D auto handoff]');
    expect(auto).toContain('41.3%');
    expect(auto).toContain('새 세션을 "너는 <세션명>" 으로 시작한다');
    expect(auto).not.toContain('/a4d clear 또는 /a4d close');
    const manual = buildHandoffPrompt('lane', '/p/.planning/handoff/x-lane.md', null, 'note');
    expect(manual).toContain('[A4D handoff]');
    expect(manual).toContain('/a4d clear 또는 /a4d close');
  });
});

describe('review fixes (P5)', () => {
  it('closes a work note only with a dated `## 완료` line outside code blocks', async () => {
    const { workNoteClosed } = await load();
    expect(workNoteClosed('## 완료한 것\n1회')).toBe(false);
    expect(workNoteClosed('##완료 2026-12-23')).toBe(false);
    expect(workNoteClosed('## 완료\n결과')).toBe(false);
    expect(workNoteClosed('예시:\n```md\n## 완료 2026-12-23 15:00\n```\n')).toBe(false);
    expect(workNoteClosed('## 2026-12-23 12:10 ~ 13:00\n끝\n## 완료 2026-12-23 15:00\n3회 끝')).toBe(true);
    expect(workNoteClosed('## 완료 2026-12-23 15:00 (중단: [사용자 12-23 원문] "그만")')).toBe(true);
  });

  it('a name the bot can give back with "너는 <세션명>" does not end with `.`', async () => {
    const { isValidSessionName, parseSessionName } = await load();
    expect(isValidSessionName('lane.')).toBe(false);
    expect(isValidSessionName('lane_2.0')).toBe(true);
    expect(isValidSessionName('a')).toBe(true);
    for (const name of ['lane_2.0', 'a', '증류-모델생성', 'x-']) expect(parseSessionName(`너는 ${name}`)).toBe(name);
  });

  it('measures the work note on disk', async () => {
    const { readWorkNote } = await load();
    const note = nodePath.join(proj, '2026-12-23-1210-lane.md');
    const work = nodePath.join(proj, '2026-12-23-1210-lane-작업.md');
    fs.writeFileSync(work, Buffer.from([0x23, 0x20, 0xff, 0xfe])); // invalid UTF-8
    expect(readWorkNote(note)!.size).toBe(4);
  });

  it('the handoff and entry requests keep the end point to the user\'s words and say how to stop a task', async () => {
    const { buildHandoffPrompt, buildWorkNotePrompt, buildStartPrompt } = await load();
    const note = buildHandoffPrompt('lane', '/p/2026-12-23-1400-lane.md', null, 'note', 'next');
    expect(note).toContain('끝나는 지점은 사용자가 말한 것만 `[사용자 MM-DD 원문] "…"` 으로 적는다');
    expect(note).toContain('경로를 한 줄로');
    const entry = buildWorkNotePrompt('lane', '/p/n.md', '/p/n-작업.md');
    expect(entry).toContain('(중단: [사용자 MM-DD 원문]');
    expect(entry).toContain('`## 완료…` 꼴의 소제목을 쓰지 않는다');
    const folder = { kind: 'folder' as const, path: '/p/2026-12-23-1210-lane', stamp: '2026-12-23-1210', present: { note: true, inbox: true, worklog: true } };
    expect(buildStartPrompt('lane', folder, ['/p'], '너는 lane')).toContain('보고 끝에 다시 묻는다');
    const plain = buildStartPrompt('lane', { kind: 'note', path: '/p/2026-12-23-1210-lane.md', stamp: '2026-12-23-1210' }, ['/p'], '너는 lane\n이어서 해');
    expect(plain).toContain('/a4d next 로 봇이 전했든');
  });
});
