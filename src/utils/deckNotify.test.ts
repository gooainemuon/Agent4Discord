import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyDeck } from './deckNotify.js';

let dir: string;
let calls: string; // one line per run of the fake deck: its arguments
let deck: string;

beforeEach(() => {
  dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'a4d-deck-'));
  calls = nodePath.join(dir, 'calls.txt');
  deck = nodePath.join(dir, 'deck');
  fs.writeFileSync(deck, `#!/bin/sh\necho "$@" >> "${calls}"\n`, { mode: 0o755 });
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ran = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : []);

describe.skipIf(process.platform === 'win32')('notifyDeck', () => {
  it('runs deck agent-host with the session id and the word, without being waited for', async () => {
    expect(notifyDeck('sid-1', 'ask', deck)).toBeUndefined();
    await vi.waitFor(() => expect(ran()).toEqual(['agent-host sid-1 ask']));
  });

  it('runs nothing without a command or a session id', async () => {
    notifyDeck('sid-1', 'allow', '');
    notifyDeck('', 'allow', deck);
    notifyDeck('sid-2', 'deny', deck);
    await vi.waitFor(() => expect(ran()).toContain('agent-host sid-2 deny'));
    expect(ran()).toEqual(['agent-host sid-2 deny']);
  });

  it('logs a missing or failing deck and does not throw', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => notifyDeck('sid-1', 'ask', nodePath.join(dir, 'no-such-deck'))).not.toThrow();
    await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(1));

    fs.writeFileSync(deck, '#!/bin/sh\necho "unknown word" >&2\nexit 1\n', { mode: 0o755 });
    notifyDeck('sid-1', 'ask', deck);
    await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(2));
    expect(logged.mock.calls[1]).toEqual(['[deck] agent-host ask failed:', 'unknown word']);
  });
});
