import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyDeck, notifyDeckName } from './deckNotify.js';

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

describe.skipIf(process.platform === 'win32')('notifyDeckName', () => {
  beforeEach(() => {
    // One line per argument, so a name with a space is seen to arrive as one argument.
    fs.writeFileSync(deck, `#!/bin/sh\nfor a in "$@"; do printf '[%s]' "$a" >> "${calls}"; done\necho >> "${calls}"\n`, { mode: 0o755 });
  });

  it('runs deck agent-host with the session id, "name" and the name as one argument', async () => {
    expect(notifyDeckName('sid-1', ' hmi 총괄 ', deck)).toBeUndefined();
    await vi.waitFor(() => expect(ran()).toEqual(['[agent-host][sid-1][name][hmi 총괄]']));
  });

  it('runs nothing without a command, a session id or a name, or for a name deck would read as an option', async () => {
    notifyDeckName('sid-1', 'a4d-총괄', '');
    notifyDeckName('', 'a4d-총괄', deck);
    notifyDeckName('sid-1', undefined, deck);
    notifyDeckName('sid-1', '  ', deck); // never clears a name deck already has
    notifyDeckName('sid-1', '--config', deck);
    notifyDeckName('sid-2', 'a4d-총괄', deck);
    await vi.waitFor(() => expect(ran()).toContain('[agent-host][sid-2][name][a4d-총괄]'));
    expect(ran()).toEqual(['[agent-host][sid-2][name][a4d-총괄]']);
  });

  it('logs a failing deck and does not throw', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fs.writeFileSync(deck, '#!/bin/sh\necho "usage" >&2\nexit 1\n', { mode: 0o755 });
    expect(() => notifyDeckName('sid-1', 'a4d-총괄', deck)).not.toThrow();
    await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(1));
    expect(logged.mock.calls[0]).toEqual(['[deck] agent-host name failed:', 'usage']);
  });
});
