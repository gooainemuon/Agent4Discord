import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// /a4d handoff with Discord and the Claude process replaced: what it asks for and what it leaves set.
const sent: string[] = [];
let ctx: any;

vi.mock('./sessionChannel.js', () => ({ requireSessionChannel: async () => ctx }));
vi.mock('../sessions/sessionManager.js', () => ({ sessionManager: { sendMessage: (_id: string, content: string) => void sent.push(content) } }));
vi.mock('../sessions/eventHandler.js', () => ({ startTyping: vi.fn() }));
vi.mock('../sessions/laneStart.js', () => ({ nameLane: vi.fn() }));
vi.mock('../interactions/directoryBrowser.js', () => ({ displayPath: (p: string) => p }));
vi.mock('../sessions/sessionStore.js', () => ({
  knownHandoffRoots: () => [],
  rememberHandoffRoot: vi.fn(),
  updateSessionNameInGuild: vi.fn(),
}));

let proj: string;

function interaction(options: Record<string, string> = {}) {
  const replies: string[] = [];
  return {
    replies,
    options: { getString: (k: string) => options[k] ?? null },
    reply: async (r: any) => void replies.push(r.content),
    deferReply: async () => {},
    editReply: async (r: any) => void replies.push(r.content),
  } as any;
}

beforeEach(() => {
  proj = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'a4d-cmd-handoff-'));
  sent.length = 0;
  ctx = {
    guild: { id: 'g1' },
    channel: { id: 'ch1' },
    session: { channelId: 'ch1', guildId: 'g1', cwd: proj, sessionName: 'lane', handoffNext: { message: '이어서' } },
  };
});

afterEach(() => {
  fs.rmSync(proj, { recursive: true, force: true });
});

describe('/a4d handoff', () => {
  it('asks for a new note, cancels a waiting /a4d next and turns the automatic handoff off for this session', async () => {
    const { handleHandoff } = await import('./handoff.js');
    const i = interaction();
    await handleHandoff(i);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('[A4D handoff] 이 메시지는 사용자가 아니라 봇(/a4d handoff)이 보냈다.');
    expect(ctx.session.handoffNext).toBeUndefined();
    expect(ctx.session.autoHandoffOff).toBe(true);
    expect(i.replies.at(-1)).toContain('/a4d clear');
  });

  it('asks for one more entry when the newest note has an open work note, but not with dir', async () => {
    const root = nodePath.join(proj, '.planning', 'handoff');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(nodePath.join(root, '2026-12-23-1210-lane.md'), '# 인계');
    fs.writeFileSync(nodePath.join(root, '2026-12-23-1210-lane-작업.md'), '## 2026-12-23 12:10 ~ 13:00\n');
    const { handleHandoff } = await import('./handoff.js');
    await handleHandoff(interaction());
    expect(sent[0]).toContain('인계작업노트:');
    expect(ctx.session.handoffNext).toBeUndefined();

    await handleHandoff(interaction({ dir: nodePath.join(proj, 'elsewhere') }));
    expect(sent[1]).toContain('인계 폴더:');
  });
});
