import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionManager, type ActiveSession } from './sessionManager.js';
import { notifyDeckName } from '../utils/deckNotify.js';

vi.mock('../utils/deckNotify.js', () => ({ notifyDeckName: vi.fn() })); // never the device's real deck

beforeEach(() => {
  vi.mocked(notifyDeckName).mockClear();
});

function fake(channelId: string, sessionId: string, state: ActiveSession['state'] = 'idle'): ActiveSession {
  return { channelId, sessionId, state } as ActiveSession;
}

describe('claimSessionId', () => {
  const map = (sessionManager as unknown as { sessions: Map<string, ActiveSession> }).sessions;

  it('lets one caller claim a session id until it is released', () => {
    expect(sessionManager.claimSessionId('s-1')).toBe(true);
    expect(sessionManager.claimSessionId('s-1')).toBe(false); // a second click while the first is in flight
    sessionManager.releaseSessionId('s-1');
    expect(sessionManager.claimSessionId('s-1')).toBe(true);
    sessionManager.releaseSessionId('s-1');
  });

  it('refuses an id another channel runs, but not one that channel itself or a stopped session holds', () => {
    map.set('chA', fake('chA', 's-2'));
    map.set('chB', fake('chB', 's-3', 'stopped'));
    try {
      expect(sessionManager.claimSessionId('s-2')).toBe(false);
      expect(sessionManager.claimSessionId('s-2', 'chA')).toBe(true);
      sessionManager.releaseSessionId('s-2');
      expect(sessionManager.claimSessionId('s-3')).toBe(true);
      sessionManager.releaseSessionId('s-3');
    } finally {
      map.delete('chA');
      map.delete('chB');
    }
  });
});

describe('event processing', () => {
  it('keeps a turn running through system messages until its result', async () => {
    const seen: string[] = [];
    const session = { channelId: 'chP', guildId: 'g', sessionId: 's-p', state: 'running' } as ActiveSession;
    // System messages (init, status, hooks, tasks) arrive in the middle of a turn.
    session.query = (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 's-p' };
      seen.push(session.state);
      yield { type: 'system', subtype: 'status', status: 'compacting' };
      seen.push(session.state);
      yield { type: 'result', subtype: 'success', total_cost_usd: 0 };
      seen.push(session.state);
    })() as unknown as ActiveSession['query'];
    await (sessionManager as unknown as { _processEvents(s: ActiveSession): Promise<void> })._processEvents(session);
    expect(seen).toEqual(['running', 'running', 'idle']);
  });
});

describe('deck (session name told to muon-hmi deck)', () => {
  const map = (sessionManager as unknown as { sessions: Map<string, ActiveSession> }).sessions;
  const processEvents = (s: ActiveSession) =>
    (sessionManager as unknown as { _processEvents(s: ActiveSession): Promise<void> })._processEvents(s);

  it('tells the name at the start of every turn', () => {
    const session = { channelId: 'chD', sessionId: 's-d', sessionName: 'a4d-총괄', state: 'idle', resolveNext: null, pendingMessages: [] } as unknown as ActiveSession;
    map.set('chD', session);
    try {
      sessionManager.sendMessage('chD', 'one');
      sessionManager.sendMessage('chD', 'two');
      expect(vi.mocked(notifyDeckName).mock.calls).toEqual([['s-d', 'a4d-총괄'], ['s-d', 'a4d-총괄']]);
    } finally {
      map.delete('chD');
    }
  });

  it('tells the name again when the SDK reports a new session id, and not for an id it already had', async () => {
    const session = { channelId: 'chN', guildId: 'g', sessionId: '', sessionName: 'a4d-총괄', state: 'running' } as ActiveSession;
    session.query = (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 's-new' };
      yield { type: 'system', subtype: 'init', session_id: 's-new' };
      yield { type: 'result', subtype: 'success', total_cost_usd: 0 };
    })() as unknown as ActiveSession['query'];
    await processEvents(session);
    expect(vi.mocked(notifyDeckName).mock.calls).toEqual([['s-new', 'a4d-총괄']]);
  });
});
