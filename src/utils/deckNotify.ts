// Tells muon-hmi's deck (a PC app that shows this device's Claude Code sessions on a board) when a
// Discord session waits for the user. deck follows sessions through Claude Code hooks, but for an SDK
// session the PermissionRequest hook also fires for calls the bot allows without asking, so only the
// bot knows when buttons are really up and what the user answered:
//
//   deck agent-host <claude session id> ask     buttons posted: the session waits
//   deck agent-host <claude session id> allow   the user allowed
//   deck agent-host <claude session id> deny    the user denied
//
// The path of deck is `deckCommand` in this device's config.json; without it nothing is run.
import { execFile } from 'node:child_process';
import { loadConfig } from '../config.js';

export type DeckWord = 'ask' | 'allow' | 'deny';

const TIMEOUT_MS = 5000;

function configuredCommand(): string {
  try {
    return loadConfig().deckCommand;
  } catch {
    return '';
  }
}

/** Run deck without waiting for it. A missing or failing deck is logged and never reaches the caller. */
export function notifyDeck(sessionId: string, word: DeckWord, command: string = configuredCommand()): void {
  if (!command || !sessionId) return;
  try {
    execFile(command, ['agent-host', sessionId, word], { timeout: TIMEOUT_MS }, (err, _stdout, stderr) => {
      if (err) console.error(`[deck] agent-host ${word} failed:`, String(stderr).trim() || err.message);
    });
  } catch (err) {
    console.error(`[deck] agent-host ${word} failed:`, err);
  }
}
