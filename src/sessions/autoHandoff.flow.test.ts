import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveSession } from './sessionManager.js';

// The flow of runAutoHandoff with Discord and the Claude process replaced: what it sends, when it clears.
const sent: string[] = [];
const channelLines: string[] = [];
let fresh: ActiveSession;
const clearSession = vi.fn();

vi.mock('../utils/deckNotify.js', () => ({ notifyDeckName: vi.fn() }));
vi.mock('./eventHandler.js', () => ({ startTyping: vi.fn() }));
vi.mock('../interactions/directoryBrowser.js', () => ({ displayPath: (p: string) => p }));
vi.mock('./laneStart.js', () => ({
  prepareLaneMessage: (s: ActiveSession, text: string) => {
    s.sessionName = text.replace('너는 ', '');
    return { content: `[start] ${text}`, notice: 'named' };
  },
}));
vi.mock('./clearSession.js', () => ({ clearSession: (...args: unknown[]) => clearSession(...args) }));
vi.mock('./sessionManager.js', () => {
  const sessions = new Map<string, ActiveSession>();
  return {
    sessionManager: {
      getSession: (id: string) => sessions.get(id) ?? null,
      sendMessage: (id: string, content: string) => {
        const s = sessions.get(id)!;
        s.state = 'running';
        s.sentCount++;
        sent.push(content);
      },
      _set: (s: ActiveSession) => sessions.set(s.channelId, s),
    },
  };
});

let home: string;
let proj: string;
const realHome = process.env.HOME;
const channel = { id: 'ch1', send: async (line: string) => void channelLines.push(line) } as any;

function session(name?: string): ActiveSession {
  return {
    channelId: 'ch1', guildId: 'g1', cwd: proj, sessionName: name, state: 'idle', pendingMessages: [],
    backgroundTasks: new Set(), sentCount: 0, resultCount: 0,
  } as unknown as ActiveSession;
}

/** The end of a turn as sessionManager records it. */
function endTurn(s: ActiveSession): void {
  s.state = 'idle';
  s.resultCount++;
}

async function load() {
  const mod = await import('./autoHandoff.js');
  const { sessionManager } = (await import('./sessionManager.js')) as any;
  return {
    run: mod.runAutoHandoff,
    next: mod.requestHandoffNext,
    MAX_REQUESTS_PER_WINDOW: mod.MAX_REQUESTS_PER_WINDOW,
    set: sessionManager._set as (s: ActiveSession) => void,
  };
}

beforeEach(() => {
  home = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'a4d-auto-'));
  proj = nodePath.join(home, 'proj');
  fs.mkdirSync(proj);
  process.env.HOME = home;
  sent.length = 0;
  channelLines.length = 0;
  vi.resetModules();
  clearSession.mockReset();
  clearSession.mockImplementation(async () => {
    const { sessionManager } = (await import('./sessionManager.js')) as any;
    fresh = session();
    sessionManager._set(fresh);
    return { fresh, rawCwd: proj, model: 'opus' };
  });
});

afterEach(() => {
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
});

describe('runAutoHandoff', () => {
  it('asks for a note, clears once it is there and starts the lane again', async () => {
    const { run, set } = await load();
    const s = session('lane');
    set(s);
    await run({} as any, channel, s, 30, 25);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('[A4D auto handoff]');
    const target = s.autoHandoff!.target;
    expect(target.startsWith(nodePath.join(proj, '.planning', 'handoff'))).toBe(true);

    fs.writeFileSync(target, '# 인계'); // the session writes the note during the handoff turn
    endTurn(s);
    await run({} as any, channel, s, 31, 25);
    expect(clearSession).toHaveBeenCalledTimes(1);
    expect(sent[1]).toBe('[start] 너는 lane');
    expect(fresh.autoHandoffFresh).toBe(true);
  });

  it('does not clear when a message went in after the request, and asks for a new note in the next minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    vi.setSystemTime(new Date(2026, 11, 22, 21, 10, 5));
    try {
      const { run, set } = await load();
      const s = session('lane');
      set(s);
      await run({} as any, channel, s, 30, 25);
      const first = s.autoHandoff!.target;
      fs.writeFileSync(first, '# 인계');
      s.sentCount++; // an inbox or user message after the handoff request
      endTurn(s); // the handoff turn
      endTurn(s); // the slipped-in turn
      await run({} as any, channel, s, 31, 25);
      expect(clearSession).not.toHaveBeenCalled();
      expect(s.autoHandoffOff).toBeFalsy();
      expect(sent).toHaveLength(1); // this minute's note exists: no second request yet

      vi.setSystemTime(new Date(2026, 11, 22, 21, 11, 6));
      await vi.advanceTimersByTimeAsync(61_000);
      expect(sent).toHaveLength(2);
      expect(s.autoHandoff!.target).not.toBe(first); // a new note, the old one untouched
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops asking after too many requests in an hour', async () => {
    const { run, set, MAX_REQUESTS_PER_WINDOW } = await load();
    const s = session('lane');
    set(s);
    for (let i = 0; i < MAX_REQUESTS_PER_WINDOW + 1; i++) {
      s.autoHandoff = undefined;
      fs.rmSync(nodePath.join(proj, '.planning'), { recursive: true, force: true }); // no same-minute note in the way
      s.state = 'idle';
      await run({} as any, channel, s, 30, 25);
    }
    expect(sent).toHaveLength(MAX_REQUESTS_PER_WINDOW);
    expect(s.autoHandoffOff).toBe(true);
  });

  it('gives up without clearing when the handoff turn wrote no note', async () => {
    const { run, set } = await load();
    const s = session('lane');
    set(s);
    await run({} as any, channel, s, 30, 25);
    endTurn(s);
    await run({} as any, channel, s, 30, 25);
    expect(clearSession).not.toHaveBeenCalled();
    expect(s.autoHandoffOff).toBe(true);
    await run({} as any, channel, s, 90, 25);
    expect(sent).toHaveLength(1); // never asks again in this session
  });

  it('turns itself off when a fresh session starts over the threshold, instead of looping', async () => {
    const { run, set } = await load();
    const s = session('lane');
    s.autoHandoffFresh = true;
    set(s);
    endTurn(s); // the start turn
    await run({} as any, channel, s, 27, 25);
    expect(sent).toHaveLength(0);
    expect(s.autoHandoffOff).toBe(true);
  });

  it('leaves unnamed sessions alone', async () => {
    const { run, set } = await load();
    const unnamed = session();
    set(unnamed);
    await run({} as any, channel, unnamed, 90, 25);
    unnamed.backgroundTasks.add('t1');
    await run({} as any, channel, unnamed, 90, 25);
    expect(sent).toHaveLength(0);
  });

  it('with a background task running it only says to wind down, once, and hands off when the task is done', async () => {
    const { run, set } = await load();
    const s = session('lane');
    s.backgroundTasks.add('t1');
    set(s);
    await run({} as any, channel, s, 26, 25);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('[A4D wind-down]');
    expect(s.autoHandoff).toBeUndefined();

    endTurn(s); // the one-line answer
    await run({} as any, channel, s, 26.5, 25);
    expect(sent).toHaveLength(1); // not said twice

    s.backgroundTasks.clear();
    endTurn(s); // the turn the finished task set off
    await run({} as any, channel, s, 27, 25);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('[A4D auto handoff]');
    expect(clearSession).not.toHaveBeenCalled();
  });

  describe('/a4d next', () => {
    it('hands over under the threshold, passes the message on and leaves the automatic limits alone', async () => {
      const { run, next, set } = await load();
      const s = session('lane');
      s.autoHandoffOff = true; // the automatic one is off here; the user's request still goes
      set(s);
      expect(await next({} as any, channel, s, 25, '3회부터 이어서 해')).toBe('started');
      expect(sent[0]).toContain('(/a4d next)');
      expect(s.handoffNext).toBeUndefined();
      fs.writeFileSync(s.autoHandoff!.target, '# 인계');
      endTurn(s);
      await run({} as any, channel, s, 4, 25);
      expect(clearSession).toHaveBeenCalledTimes(1);
      expect(sent[1]).toBe('[start] 너는 lane\n3회부터 이어서 해');
      expect(fresh.autoHandoffFresh).toBe(false); // its first turn does what the message says
      expect(channelLines.some((l) => l.includes('넘기기(`/a4d next`)'))).toBe(true);
    });

    it('waits for the running turn, then asks at its end', async () => {
      const { run, next, set } = await load();
      const s = session('lane');
      s.state = 'running';
      set(s);
      expect(await next({} as any, channel, s, 25)).toBe('turn');
      expect(sent).toHaveLength(0);
      endTurn(s);
      await run({} as any, channel, s, 5, 25);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain('(/a4d next)');
    });

    it('with background tasks it says to wind down and asks once they are done', async () => {
      const { run, next, set } = await load();
      const s = session('lane');
      s.backgroundTasks.add('t1');
      set(s);
      expect(await next({} as any, channel, s, 25)).toBe('tasks');
      expect(sent[0]).toContain('[A4D wind-down]');
      expect(sent[0]).toContain('/a4d next');
      endTurn(s);
      s.backgroundTasks.clear();
      endTurn(s);
      await run({} as any, channel, s, 5, 25);
      expect(sent[1]).toContain('[A4D handoff]');
    });

    it('joins a handoff already under way, and a missing note does not turn the automatic one off', async () => {
      const { run, next, set } = await load();
      const s = session('lane');
      set(s);
      await run({} as any, channel, s, 30, 25);
      expect(await next({} as any, channel, s, 25, '이어서')).toBe('joined');
      expect(sent).toHaveLength(1);
      endTurn(s); // no note written
      await run({} as any, channel, s, 30, 25);
      expect(clearSession).not.toHaveBeenCalled();
      expect(s.autoHandoffOff).toBeFalsy();
      expect(channelLines.at(-1)).toContain('`/a4d next` 를 다시');
    });

    it('is not held back by the hourly limit of the automatic handoff', async () => {
      const { run, next, set, MAX_REQUESTS_PER_WINDOW } = await load();
      const s = session('lane');
      set(s);
      for (let i = 0; i < MAX_REQUESTS_PER_WINDOW + 1; i++) {
        s.autoHandoff = undefined;
        fs.rmSync(nodePath.join(proj, '.planning'), { recursive: true, force: true });
        s.state = 'idle';
        await run({} as any, channel, s, 30, 25);
      }
      expect(s.autoHandoffOff).toBe(true);
      sent.length = 0;
      fs.rmSync(nodePath.join(proj, '.planning'), { recursive: true, force: true });
      s.state = 'idle';
      expect(await next({} as any, channel, s, 25)).toBe('started');
      expect(sent).toHaveLength(1);
    });
  });

  describe('with an open work note', () => {
    function mkTask(): { note: string; work: string } {
      const root = nodePath.join(proj, '.planning', 'handoff');
      fs.mkdirSync(root, { recursive: true });
      const note = nodePath.join(root, '2026-12-23-1210-lane.md');
      const work = nodePath.join(root, '2026-12-23-1210-lane-작업.md');
      fs.writeFileSync(note, '# 인계\n끝나는 지점: 3회');
      fs.writeFileSync(work, '# 인계작업노트\n## 2026-12-23 12:10 ~ 13:00\n1회 끝\n');
      return { note, work };
    }

    it('asks for one more entry instead of a new note, clears once it is there and lets the new session go on', async () => {
      const { run, set } = await load();
      const { note, work } = mkTask();
      const s = session('lane');
      set(s);
      await run({} as any, channel, s, 30, 25);
      expect(sent[0]).toContain('[A4D auto handoff]');
      expect(sent[0]).toContain(`인계작업노트: ${work}`);
      expect(s.autoHandoff!.target).toBe(note);
      expect(s.autoHandoff!.workNote!.path).toBe(work);

      fs.appendFileSync(work, '## 2026-12-23 13:00 ~ 14:00\n2회 끝\n');
      endTurn(s);
      await run({} as any, channel, s, 31, 25);
      expect(clearSession).toHaveBeenCalledTimes(1);
      expect(sent[1]).toBe('[start] 너는 lane');
      expect(fresh.autoHandoffFresh).toBe(false); // its first turn goes on with the task
      expect(fs.readdirSync(nodePath.dirname(note))).toHaveLength(2); // still one note and one work note
    });

    it('gives up without clearing when no entry was appended', async () => {
      const { run, set } = await load();
      mkTask();
      const s = session('lane');
      set(s);
      await run({} as any, channel, s, 30, 25);
      endTurn(s);
      await run({} as any, channel, s, 30, 25);
      expect(clearSession).not.toHaveBeenCalled();
      expect(s.autoHandoffOff).toBe(true);
      expect(channelLines.at(-1)).toContain('새 항목이 붙지 않아');
    });

    it('asks for a new note once the work note is closed, and the session after that only reports', async () => {
      const { run, set } = await load();
      const { note, work } = mkTask();
      fs.appendFileSync(work, '## 완료 2026-12-23 15:00\n3회 끝\n');
      const s = session('lane');
      set(s);
      await run({} as any, channel, s, 30, 25);
      expect(s.autoHandoff!.workNote).toBeUndefined();
      expect(s.autoHandoff!.target).not.toBe(note);
      fs.writeFileSync(s.autoHandoff!.target, '# 인계');
      endTurn(s);
      await run({} as any, channel, s, 31, 25);
      expect(clearSession).toHaveBeenCalledTimes(1);
      expect(fresh.autoHandoffFresh).toBe(true);
    });
  });
});

describe('review fixes (P5)', () => {
  it('waits while the CLI has a user send queued, and a message during the handoff turn asks again instead of giving up', async () => {
    const { run, set } = await load();
    const s = session('lane');
    set(s);
    s.queuedTurns = 1; // a message sent mid-turn runs as its own turn after this result
    await run({} as any, channel, s, 30, 25);
    expect(sent).toHaveLength(0);
    s.queuedTurns = 0;
    endTurn(s);
    await run({} as any, channel, s, 30, 25);
    expect(sent).toHaveLength(1);

    s.sentCount++; // the user writes during the handoff turn
    s.queuedTurns = 1;
    endTurn(s); // the handoff turn ends with that message still queued
    expect(await run({} as any, channel, s, 30, 25)).toBe('wait');
    s.queuedTurns = 0;
    endTurn(s); // the user's turn
    await run({} as any, channel, s, 30, 25);
    expect(clearSession).not.toHaveBeenCalled();
    expect(s.autoHandoffOff).toBeFalsy();
    expect(channelLines.some((l) => l.includes('다른 턴이 돌아'))).toBe(true);
  });

  it('a result that comes in while a step runs is looked at again once it is done', async () => {
    const { run, set } = await load();
    const s = session('lane');
    s.backgroundTasks.add('t1');
    set(s);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = { id: 'ch1', send: async (line: string) => { channelLines.push(line); await gate; } } as any;
    const first = run({} as any, slow, s, 30, 25); // the wind-down notice; its channel line hangs
    s.backgroundTasks.clear();
    endTurn(s);
    expect(await run({} as any, slow, s, 30, 25)).toBe('skipped');
    release();
    await first;
    await new Promise((r) => setImmediate(r));
    expect(sent.some((m) => m.includes('[A4D auto handoff]'))).toBe(true);
  });

  it('takes the step when the last background task ends and the CLI stays quiet, not while it runs a turn', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    try {
      const mod = await import('./autoHandoff.js');
      const { sessionManager } = (await import('./sessionManager.js')) as any;
      const s = session('lane');
      sessionManager._set(s);
      s.backgroundTasks.add('t1');
      expect(await mod.requestHandoffNext({} as any, channel, s, 25)).toBe('tasks');
      endTurn(s); // the wind-down turn
      s.backgroundTasks.clear();

      s.lastEventAt = Date.now();
      mod.onBackgroundDone({} as any, channel, s, 25);
      await vi.advanceTimersByTimeAsync(mod.QUIET_MS / 2);
      s.lastEventAt = Date.now(); // the CLI started a turn for the task's end
      await vi.advanceTimersByTimeAsync(mod.QUIET_MS);
      expect(sent).toHaveLength(1);

      s.lastEventAt = Date.now();
      mod.onBackgroundDone({} as any, channel, s, 25);
      await vi.advanceTimersByTimeAsync(mod.QUIET_MS);
      expect(sent[1]).toContain('[A4D handoff]');
      expect(sent[1]).toContain('(/a4d next)');
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops after MAX_PER_WINDOW automatic handoffs in an hour', async () => {
    const mod = await import('./autoHandoff.js');
    const { sessionManager } = (await import('./sessionManager.js')) as any;
    let s = session('lane');
    sessionManager._set(s);
    for (let i = 0; i < mod.MAX_PER_WINDOW; i++) {
      fs.rmSync(nodePath.join(proj, '.planning'), { recursive: true, force: true }); // no same-minute note in the way
      await mod.runAutoHandoff({} as any, channel, s, 30, 25);
      fs.writeFileSync(s.autoHandoff!.target, '# 인계');
      endTurn(s);
      await mod.runAutoHandoff({} as any, channel, s, 30, 25);
      s = fresh;
      endTurn(s); // the new session's start turn
      await mod.runAutoHandoff({} as any, channel, s, 5, 25);
    }
    expect(clearSession).toHaveBeenCalledTimes(mod.MAX_PER_WINDOW);
    fs.rmSync(nodePath.join(proj, '.planning'), { recursive: true, force: true });
    expect(await mod.runAutoHandoff({} as any, channel, s, 30, 25)).toBe('limited');
    expect(s.autoHandoffOff).toBe(true);
  });

  it('an error during /a4d next leaves the automatic handoff on; one during the automatic handoff turns it off', async () => {
    const { run, next, set } = await load();
    const s = session('lane');
    set(s);
    clearSession.mockImplementationOnce(async () => {
      throw new Error('boom');
    });
    expect(await next({} as any, channel, s, 25)).toBe('started');
    fs.writeFileSync(s.autoHandoff!.target, '# 인계');
    endTurn(s);
    expect(await run({} as any, channel, s, 5, 25)).toBe('error');
    expect(s.autoHandoffOff).toBeFalsy();
    expect(channelLines.at(-1)).toContain('`/a4d next` 를 다시 부르거나');

    fs.rmSync(nodePath.join(proj, '.planning'), { recursive: true, force: true });
    clearSession.mockImplementationOnce(async () => {
      throw new Error('boom');
    });
    await run({} as any, channel, s, 30, 25);
    fs.writeFileSync(s.autoHandoff!.target, '# 인계');
    endTurn(s);
    expect(await run({} as any, channel, s, 30, 25)).toBe('error');
    expect(s.autoHandoffOff).toBe(true);
  });
});
