// Tells muon-hmi's deck (a PC app that shows this device's Claude Code sessions on a board) what only
// the bot knows about a Discord session. deck follows sessions through Claude Code hooks, but for an SDK
// session the PermissionRequest hook also fires for calls the bot allows without asking, so only the
// bot knows when buttons are really up and what the user answered. The lane name from "너는 <세션명>"
// is also the bot's alone:
//
//   deck agent-host <claude session id> ask           buttons posted: the session waits
//   deck agent-host <claude session id> allow         the user allowed
//   deck agent-host <claude session id> deny          the user denied
//   deck agent-host <claude session id> name <name>   the session's name, shown instead of its folder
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

function runDeck(command: string, sessionId: string, word: string, rest: string[] = []): void {
  try {
    execFile(command, ['agent-host', sessionId, word, ...rest], { timeout: TIMEOUT_MS }, (err, _stdout, stderr) => {
      if (err) console.error(`[deck] agent-host ${word} failed:`, String(stderr).trim() || err.message);
    });
  } catch (err) {
    console.error(`[deck] agent-host ${word} failed:`, err);
  }
}

/** Run deck without waiting for it. A missing or failing deck is logged and never reaches the caller. */
export function notifyDeck(sessionId: string, word: DeckWord, command: string = configuredCommand()): void {
  if (!command || !sessionId) return;
  runDeck(command, sessionId, word);
}

/**
 * Tell deck the session's name, the same way as {@link notifyDeck}. Safe to repeat: deck writes nothing
 * when the name is the one it has. An unnamed session is left alone (its card keeps the folder name),
 * and so is a name that starts with "-", which deck would read as an option.
 */
export function notifyDeckName(sessionId: string, name: string | undefined, command: string = configuredCommand()): void {
  const trimmed = name?.trim();
  if (!command || !sessionId || !trimmed || trimmed.startsWith('-')) return;
  runDeck(command, sessionId, 'name', [trimmed]);
}
