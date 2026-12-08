// Shared query() options that give Discord sessions the user's Claude Code setup.
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Options } from '@anthropic-ai/claude-agent-sdk';

/** Set in every Discord session so hooks and scripts can tell it apart from app/terminal sessions. */
export const SESSION_ENV_FLAG = 'A4D_SESSION';
/** Read by muon-hmi's deck hook (see deckNotify.ts): the kind of session its board card shows. */
export const DECK_KIND_ENV = 'DECK_AGENT_KIND';

const RULES_RELATIVE = nodePath.join('.claude', 'modes', 'discord.md');
/** The rules every device's bot gives its sessions: the repository's rules/ (two levels above this file). */
export const REPO_RULES_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..', '..', 'rules');
const REPO_RULE_FILES = ['discord.md', 'handoff.md'];

const PREAMBLE =
  '이 세션은 Agent4Discord 를 통해 Discord 채널에서 돌아가는 CLI 세션이다. ' +
  '사용자는 Discord 로 메시지를 보내고 답을 읽는다. 앱(데스크톱) 세션 전용 규칙은 적용하지 않는다.';

/** Discord rule files in load order: the shared ones, then this device's extras, then the project's own. */
export function discordRulesPaths(cwd: string, homeDir: string = os.homedir(), rulesDir: string = REPO_RULES_DIR): string[] {
  const device = nodePath.join(homeDir, RULES_RELATIVE);
  const project = nodePath.join(cwd, RULES_RELATIVE);
  return [...REPO_RULE_FILES.map((f) => nodePath.join(rulesDir, f)), device, ...(project === device ? [] : [project])];
}

/** System prompt text appended to the claude_code preset. Missing or unreadable files are skipped. */
export function buildDiscordRules(cwd: string, homeDir: string = os.homedir(), rulesDir: string = REPO_RULES_DIR): string {
  const parts = [PREAMBLE];
  for (const file of discordRulesPaths(cwd, homeDir, rulesDir)) {
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf-8').trim();
    } catch {
      continue;
    }
    if (text) parts.push(`<!-- ${file} -->\n${text}`);
  }
  return parts.join('\n\n');
}

/**
 * Without settingSources the SDK runs in isolation mode: no CLAUDE.md, settings, permission
 * rules or hooks, and no Claude Code system prompt. Discord sessions should behave like the CLI.
 */
export function sessionContextOptions(
  cwd: string,
  homeDir: string = os.homedir(),
  rulesDir: string = REPO_RULES_DIR,
): Pick<Options, 'settingSources' | 'systemPrompt' | 'env'> {
  return {
    settingSources: ['user', 'project', 'local'],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: buildDiscordRules(cwd, homeDir, rulesDir) },
    env: { ...process.env, [SESSION_ENV_FLAG]: '1', [DECK_KIND_ENV]: 'discord' },
  };
}
