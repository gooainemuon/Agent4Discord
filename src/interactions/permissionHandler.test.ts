import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ButtonInteraction, TextChannel } from 'discord.js';
import { clearAlwaysAllowed, handlePermission, requestPermission } from './permissionHandler.js';
import { sessionManager, type ActiveSession } from '../sessions/sessionManager.js';
import { notifyDeck } from '../utils/deckNotify.js';

vi.mock('../utils/deckNotify.js', () => ({ notifyDeck: vi.fn() })); // never the device's real deck

const map = (sessionManager as unknown as { sessions: Map<string, ActiveSession> }).sessions;

function fakeChannel(id: string, state: ActiveSession['state'] | null = 'running') {
  if (state) map.set(id, { channelId: id, sessionId: `sid-${id}`, state } as ActiveSession);
  const edit = vi.fn(async () => undefined);
  const send = vi.fn(async (_m: unknown) => ({ id: `msg-${id}`, edit }));
  const channel = { id, send } as unknown as TextChannel;
  return { channel, edit, send };
}

function buttonIds(send: ReturnType<typeof fakeChannel>['send']): string[] {
  const msg = send.mock.calls[0][0] as { components: { toJSON(): { components: { custom_id: string }[] } }[] };
  return msg.components[0].toJSON().components.map((c) => c.custom_id.split(':').pop()!);
}

/** Click a button of the `nth` request posted to `send`. */
async function click(send: ReturnType<typeof fakeChannel>['send'], action: string, userId = 'u1', nth = 0): Promise<void> {
  const msg = send.mock.calls[nth][0] as { components: { toJSON(): { components: { custom_id: string }[] } }[] };
  const customId = msg.components[0].toJSON().components.map((c) => c.custom_id).find((id) => id.endsWith(`:${action}`))!;
  await handlePermission({
    customId,
    user: { id: userId },
    message: { embeds: [{ title: 'Permission Request' }] },
    update: vi.fn(async () => undefined),
    reply: vi.fn(async () => undefined),
  } as unknown as ButtonInteraction);
}

afterEach(() => {
  map.clear();
  vi.useRealTimers();
  vi.mocked(notifyDeck).mockClear();
});

describe('requestPermission', () => {
  it('waits without a timeout and is denied when the session stops', async () => {
    vi.useFakeTimers();
    const { channel, edit } = fakeChannel('ch-stop');
    let settled = false;
    const result = requestPermission(channel, 'u1', 'mcp__github__create_issue', { title: 'x' }).then((r) => {
      settled = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000); // a day: the old 60s timeout is gone
    expect(settled).toBe(false);

    sessionManager.emit('stopped', 'ch-stop');
    await expect(result).resolves.toMatchObject({ behavior: 'deny' });
    expect(edit).toHaveBeenCalledOnce(); // buttons disabled
  });

  it('only cancels requests of the stopped channel', async () => {
    const a = fakeChannel('ch-a');
    const b = fakeChannel('ch-b');
    let bSettled = false;
    const ra = requestPermission(a.channel, 'u1', 'mcp__github__create_issue', { title: 'a' });
    void requestPermission(b.channel, 'u1', 'mcp__github__create_issue', { title: 'b' }).then(() => { bSettled = true; });
    await Promise.resolve();
    await Promise.resolve();

    sessionManager.emit('stopped', 'ch-a');
    await expect(ra).resolves.toMatchObject({ behavior: 'deny' });
    await Promise.resolve();
    expect(bSettled).toBe(false);
    sessionManager.emit('stopped', 'ch-b'); // clean up
  });

  it('denies at once when the session already ended while the request was being posted', async () => {
    const { channel, edit } = fakeChannel('ch-dead', 'stopped');
    await expect(requestPermission(channel, 'u1', 'mcp__github__create_issue', { title: 'x' })).resolves.toMatchObject({ behavior: 'deny' });
    expect(edit).toHaveBeenCalledOnce();
  });

  it('offers no "Always Allow" for Bash, but does for other tools', async () => {
    const bash = fakeChannel('ch-bash');
    void requestPermission(bash.channel, 'u1', 'Bash', { command: 'rm -rf build' });
    await vi.waitFor(() => expect(bash.send).toHaveBeenCalled());
    expect(buttonIds(bash.send)).toEqual(['allow', 'deny', 'details']);

    const mcp = fakeChannel('ch-mcp');
    void requestPermission(mcp.channel, 'u1', 'mcp__github__create_issue', { title: 'x' });
    await vi.waitFor(() => expect(mcp.send).toHaveBeenCalled());
    expect(buttonIds(mcp.send)).toEqual(['allow', 'always', 'deny', 'details']);

    sessionManager.emit('stopped', 'ch-bash');
    sessionManager.emit('stopped', 'ch-mcp');
  });

  it('runs a safe shell command without posting a request', async () => {
    const { channel, send } = fakeChannel('ch-safe');
    const input = { command: 'git -C /r log --oneline -5 && grep -rn foo /elsewhere | head' };
    await expect(requestPermission(channel, 'u1', 'Bash', input)).resolves.toEqual({ behavior: 'allow', updatedInput: input });
    expect(send).not.toHaveBeenCalled();
  });

  it('passes the original tool input on allow, not an empty object', async () => {
    const { channel } = fakeChannel('ch-input');
    const input = { file_path: '/p/a.ts', pattern: 'x' };
    await expect(requestPermission(channel, 'u1', 'Read', input)).resolves.toEqual({ behavior: 'allow', updatedInput: input });
  });
});

describe('deck (permission requests told to muon-hmi deck)', () => {
  const ISSUE = 'mcp__github__create_issue';

  it('says ask when the buttons are up, then what the user answered', async () => {
    const { channel, send } = fakeChannel('ch-deck');
    const result = requestPermission(channel, 'u1', 'Bash', { command: 'rm -rf build' });
    await vi.waitFor(() => expect(notifyDeck).toHaveBeenCalledWith('sid-ch-deck', 'ask'));

    await click(send, 'allow');
    await expect(result).resolves.toMatchObject({ behavior: 'allow' });
    expect(vi.mocked(notifyDeck).mock.calls).toEqual([['sid-ch-deck', 'ask'], ['sid-ch-deck', 'allow']]);
  });

  it('says deny for Deny and allow for Always Allow', async () => {
    const denied = fakeChannel('ch-deny');
    const r1 = requestPermission(denied.channel, 'u1', ISSUE, { title: 'x' });
    await vi.waitFor(() => expect(denied.send).toHaveBeenCalled());
    await click(denied.send, 'deny');
    await expect(r1).resolves.toMatchObject({ behavior: 'deny' });
    expect(notifyDeck).toHaveBeenLastCalledWith('sid-ch-deny', 'deny');

    const always = fakeChannel('ch-always');
    const r2 = requestPermission(always.channel, 'u1', ISSUE, { title: 'x' });
    await vi.waitFor(() => expect(always.send).toHaveBeenCalled());
    await click(always.send, 'always');
    await expect(r2).resolves.toMatchObject({ behavior: 'allow' });
    expect(notifyDeck).toHaveBeenLastCalledWith('sid-ch-always', 'allow');

    // Passed without buttons from now on: deck learns that from its hook, not from the bot.
    vi.mocked(notifyDeck).mockClear();
    await requestPermission(always.channel, 'u1', ISSUE, { title: 'y' });
    expect(notifyDeck).not.toHaveBeenCalled();
    clearAlwaysAllowed('ch-always');
  });

  it('keeps the session waiting until the last open request of the channel is answered', async () => {
    const { channel, send } = fakeChannel('ch-two');
    const r1 = requestPermission(channel, 'u1', 'Bash', { command: 'rm a' });
    const r2 = requestPermission(channel, 'u1', 'Bash', { command: 'rm b' });
    await vi.waitFor(() => expect(notifyDeck).toHaveBeenCalledTimes(2)); // ask, ask
    vi.mocked(notifyDeck).mockClear();

    await click(send, 'deny');
    await expect(r1).resolves.toMatchObject({ behavior: 'deny' });
    expect(notifyDeck).not.toHaveBeenCalled(); // the other request is still open

    await click(send, 'allow', 'u1', 1);
    await expect(r2).resolves.toMatchObject({ behavior: 'allow' });
    expect(vi.mocked(notifyDeck).mock.calls).toEqual([['sid-ch-two', 'allow']]);
  });

  it('says nothing for calls allowed without asking, other users\' clicks, Details, or a session that ended', async () => {
    const safe = fakeChannel('ch-quiet');
    await requestPermission(safe.channel, 'u1', 'Read', { file_path: '/p/a.ts' });
    expect(notifyDeck).not.toHaveBeenCalled();

    const dead = fakeChannel('ch-gone', 'stopped');
    await requestPermission(dead.channel, 'u1', ISSUE, { title: 'x' });
    expect(notifyDeck).not.toHaveBeenCalled();

    const open = fakeChannel('ch-open');
    const result = requestPermission(open.channel, 'u1', ISSUE, { title: 'x' });
    await vi.waitFor(() => expect(notifyDeck).toHaveBeenCalledTimes(1)); // ask
    await click(open.send, 'allow', 'someone-else');
    await click(open.send, 'details');
    sessionManager.emit('stopped', 'ch-open');
    await expect(result).resolves.toMatchObject({ behavior: 'deny' });
    expect(notifyDeck).toHaveBeenCalledTimes(1);
  });
});
