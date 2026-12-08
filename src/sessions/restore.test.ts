import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client, TextChannel } from 'discord.js';

let home: string;
const realHome = process.env.HOME;
const GUILD = 'g1';
const BOT = 'bot-1';

function writeGuild(activeSessions: Record<string, unknown>): void {
  const dir = nodePath.join(home, '.agent4discord', 'guilds');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(nodePath.join(dir, `${GUILD}.json`), JSON.stringify({ guildId: GUILD, activeSessions }));
}

function fakeChannel(id: string, sessionIdField: string, dir = '/proj') {
  const edit = vi.fn(async () => undefined);
  const statusMsg = {
    author: { id: BOT },
    embeds: [{ fields: [
      { name: 'Directory', value: dir },
      { name: 'Model', value: 'opus' },
      { name: 'Session ID', value: sessionIdField },
    ] }],
    edit,
  };
  const send = vi.fn(async (_text: string) => undefined);
  const channel = {
    id,
    parentId: 'sessions-cat',
    send,
    messages: {
      fetchPins: async () => ({ items: [{ message: statusMsg }] }),
      fetch: async () => ({ find: () => undefined }),
    },
  } as unknown as TextChannel;
  return { channel, edit, send };
}

const client = { user: { id: BOT } } as unknown as Client;

vi.mock('../utils/deckNotify.js', () => ({ notifyDeck: vi.fn(), notifyDeckName: vi.fn() })); // never the device's real deck

beforeEach(() => {
  home = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'a4d-restore-'));
  process.env.HOME = home;
  vi.resetModules(); // CONFIG_DIR is computed from the home directory at import time
});

afterEach(() => {
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function load() {
  const { sessionManager } = await import('./sessionManager.js');
  const resume = vi.spyOn(sessionManager, 'resumeSession').mockImplementation(
    () => ({ totalCostUsd: 0 }) as ReturnType<typeof sessionManager.resumeSession>,
  );
  const { restoreChannelSession } = await import('./restore.js');
  return { sessionManager, resume, restoreChannelSession };
}

describe('restoreChannelSession', () => {
  it('starts the resumed session with the effort stored for the channel and keeps it stored', async () => {
    writeGuild({ ch0: { sessionId: 'sid', cwd: '/proj', createdAt: 't', userId: 'u', effort: 'xhigh' } });
    const { resume, restoreChannelSession } = await load();
    const result = await restoreChannelSession(fakeChannel('ch0', 'sid').channel, GUILD, 'u', client);
    expect(result).toMatchObject({ ok: true, effort: 'xhigh' });
    expect(resume.mock.calls[0][10]).toBe('xhigh');
    const saved = JSON.parse(fs.readFileSync(nodePath.join(home, '.agent4discord', 'guilds', `${GUILD}.json`), 'utf-8'));
    expect(saved.activeSessions.ch0.effort).toBe('xhigh');
  });

  it('uses the id stored for the channel when the embed still says pending', async () => {
    writeGuild({ ch1: { sessionId: 'stored-id', cwd: '/proj', createdAt: 't', userId: 'u' } });
    const { resume, restoreChannelSession } = await load();
    const { channel, edit } = fakeChannel('ch1', 'pending');
    const result = await restoreChannelSession(channel, GUILD, 'u', client);
    expect(result).toMatchObject({ ok: true, sessionId: 'stored-id', cwd: '/proj' });
    expect(resume.mock.calls[0][3]).toBe('stored-id');
    expect(edit).toHaveBeenCalledOnce();
  });

  it("tells deck the resumed session's name, which a resume with the same id would otherwise leave to the next turn", async () => {
    writeGuild({ ch9: { sessionId: 'sid-9', cwd: '/proj', createdAt: 't', userId: 'u', sessionName: 'a4d-총괄' } });
    const { sessionManager, resume, restoreChannelSession } = await load();
    // A named session also gets its inbox watch looked up, which reads the session's folder.
    resume.mockReturnValueOnce({ totalCostUsd: 0, cwd: home } as ReturnType<typeof sessionManager.resumeSession>);
    const { notifyDeckName } = await import('../utils/deckNotify.js');
    vi.mocked(notifyDeckName).mockClear();
    await restoreChannelSession(fakeChannel('ch9', 'sid-9').channel, GUILD, 'u', client);
    expect(notifyDeckName).toHaveBeenCalledExactlyOnceWith('sid-9', 'a4d-총괄');
  });

  it('refuses a session that another channel already runs', async () => {
    writeGuild({});
    const { sessionManager, resume, restoreChannelSession } = await load();
    vi.spyOn(sessionManager, 'findActiveBySessionId').mockReturnValue(
      { channelId: 'other' } as ReturnType<typeof sessionManager.findActiveBySessionId>,
    );
    const result = await restoreChannelSession(fakeChannel('ch2', 'shared-id').channel, GUILD, 'u', client);
    expect(result).toMatchObject({ ok: false });
    expect(result.ok ? '' : result.reason).toContain('<#other>');
    expect(resume).not.toHaveBeenCalled();
  });

  it('refuses when no id is known, instead of guessing the newest session in the directory', async () => {
    writeGuild({}); // e.g. Stop removed the entry
    const { sessionManager, resume, restoreChannelSession } = await load();
    const create = vi.spyOn(sessionManager, 'createSession');
    const result = await restoreChannelSession(fakeChannel('ch3', 'pending').channel, GUILD, 'u', client);
    expect(result).toMatchObject({ ok: false });
    expect(resume).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('starts a fresh session with the stored settings when /a4d clear left no id (no turn before the restart)', async () => {
    writeGuild({ ch3b: { sessionId: '', cwd: '/proj', createdAt: 't', userId: 'u', effort: 'high', permissionMode: 'plan', threadMode: 'off' } });
    const { sessionManager, resume, restoreChannelSession } = await load();
    const fresh = { channelId: 'ch3b', guildId: GUILD, cwd: '/proj', sessionId: '', createdAt: new Date().toISOString() };
    const create = vi.spyOn(sessionManager, 'createSession').mockImplementation(
      () => fresh as unknown as ReturnType<typeof sessionManager.createSession>,
    );
    const { channel, edit } = fakeChannel('ch3b', 'pending');
    const result = await restoreChannelSession(channel, GUILD, 'u', client);
    expect(result).toMatchObject({ ok: true, fresh: true, cwd: '/proj', effort: 'high' });
    expect(resume).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0].slice(2, 5)).toEqual(['ch3b', '/proj', 'opus']);
    expect(create.mock.calls[0][7]).toBe('plan');
    expect(create.mock.calls[0][8]).toBe('high');
    expect(fresh).toMatchObject({ threadMode: 'off', inboxWatch: true });
    expect(edit).toHaveBeenCalledOnce();
    const saved = JSON.parse(fs.readFileSync(nodePath.join(home, '.agent4discord', 'guilds', `${GUILD}.json`), 'utf-8'));
    expect(saved.activeSessions.ch3b).toMatchObject({ sessionId: '', effort: 'high', permissionMode: 'plan', threadMode: 'off' });
  });

  it('refuses a second restore of the same channel while the first is still running', async () => {
    writeGuild({ ch4: { sessionId: 'sid-4', cwd: '/proj', createdAt: 't', userId: 'u' } });
    const { resume, restoreChannelSession } = await load();
    const { channel } = fakeChannel('ch4', 'sid-4');
    const [a, b] = await Promise.all([
      restoreChannelSession(channel, GUILD, 'u', client),
      restoreChannelSession(channel, GUILD, 'u', client),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('refuses a session id that another path has claimed (Resume button in flight)', async () => {
    writeGuild({});
    const { sessionManager, resume, restoreChannelSession } = await load();
    expect(sessionManager.claimSessionId('sid-5')).toBe(true);
    const result = await restoreChannelSession(fakeChannel('ch5', 'sid-5').channel, GUILD, 'u', client);
    expect(result).toMatchObject({ ok: false });
    expect(resume).not.toHaveBeenCalled();
    sessionManager.releaseSessionId('sid-5');
  });

  it('after Stop (entry deleted) still resumes with the effort and permission mode of the stopped session', async () => {
    writeGuild({}); // Stop/Archive removed the stored entry
    const { sessionManager, resume, restoreChannelSession } = await load();
    const map = (sessionManager as unknown as { sessions: Map<string, unknown> }).sessions;
    map.set('ch6', { channelId: 'ch6', sessionId: 'sid-6', state: 'stopped', effort: 'max', permissionMode: 'plan' });
    try {
      const result = await restoreChannelSession(fakeChannel('ch6', 'sid-6').channel, GUILD, 'u', client);
      expect(result).toMatchObject({ ok: true, effort: 'max' });
      expect(resume.mock.calls[0][8]).toBe('plan');
      expect(resume.mock.calls[0][10]).toBe('max');
      const saved = JSON.parse(fs.readFileSync(nodePath.join(home, '.agent4discord', 'guilds', `${GUILD}.json`), 'utf-8'));
      expect(saved.activeSessions.ch6).toMatchObject({ effort: 'max', permissionMode: 'plan' });
    } finally {
      map.delete('ch6');
    }
  });
});


describe('autoResumeSessions', () => {
  async function run(projectFiles: Record<string, string>) {
    const cwd = fs.mkdtempSync(nodePath.join(home, 'proj-'));
    for (const [file, text] of Object.entries(projectFiles)) {
      fs.mkdirSync(nodePath.dirname(nodePath.join(cwd, file)), { recursive: true });
      fs.writeFileSync(nodePath.join(cwd, file), text);
    }
    writeGuild({ ch7: { sessionId: 'sid-7', cwd, createdAt: 't', userId: 'u' } });
    const { sessionManager } = await load();
    const relay = vi.spyOn(sessionManager, 'sendMessage').mockImplementation(() => {});
    const { autoResumeSessions } = await import('./restore.js');
    const { channel, send } = fakeChannel('ch7', 'sid-7', cwd);
    const bot = { ...client, channels: { fetch: async () => channel } } as unknown as Client;
    await autoResumeSessions(bot, [{ guildId: GUILD, sessionsCategoryId: 'sessions-cat', entries: { ch7: { userId: 'u' } } }]);
    return { relay, send };
  }

  it("sends the project's resume instructions to the session and says so in the channel", async () => {
    const { relay, send } = await run({ '.claude/a4d-on-resume.md': 'Re-arm the inbox watch.\n' });
    expect(relay).toHaveBeenCalledOnce();
    expect(relay.mock.calls[0][0]).toBe('ch7');
    expect(relay.mock.calls[0][1]).toMatch(/not from the user[\s\S]*Re-arm the inbox watch\.$/);
    expect(send.mock.calls[0][0]).toContain('a4d-on-resume.md');
  });

  it('restarts a cleared session without sending resume instructions, and says so', async () => {
    const cwd = fs.mkdtempSync(nodePath.join(home, 'proj-'));
    fs.mkdirSync(nodePath.join(cwd, '.claude'));
    fs.writeFileSync(nodePath.join(cwd, '.claude', 'a4d-on-resume.md'), 'Re-arm the inbox watch.\n');
    writeGuild({ ch8: { sessionId: '', cwd, createdAt: 't', userId: 'u' } });
    const { sessionManager } = await load();
    const relay = vi.spyOn(sessionManager, 'sendMessage').mockImplementation(() => {});
    const create = vi.spyOn(sessionManager, 'createSession').mockImplementation(
      () => ({ channelId: 'ch8', guildId: GUILD, cwd, sessionId: '', createdAt: new Date().toISOString() }) as unknown as ReturnType<typeof sessionManager.createSession>,
    );
    const { autoResumeSessions } = await import('./restore.js');
    const { channel, send } = fakeChannel('ch8', 'pending', cwd);
    const bot = { ...client, channels: { fetch: async () => channel } } as unknown as Client;
    await autoResumeSessions(bot, [{ guildId: GUILD, sessionsCategoryId: 'sessions-cat', entries: { ch8: { userId: 'u' } } }]);
    expect(create).toHaveBeenCalledOnce();
    expect(relay).not.toHaveBeenCalled();
    expect(send.mock.calls[0][0]).toContain('새 세션으로 다시 시작');
  });

  it('sends nothing to the session when the project has no resume instructions', async () => {
    const { relay, send } = await run({ '.claude/a4d-on-resume.md': '  \n' });
    expect(relay).not.toHaveBeenCalled();
    expect(send.mock.calls[0][0]).toContain('이어서 시켜 주세요');
  });
});
