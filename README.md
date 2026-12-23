<p align="center">
  <img src="https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/banner.png" alt="Agent4Discord" width="640">
</p>

<p align="center">
  <strong>Remote Claude Code sessions through Discord</strong>
</p>

<p align="center">
  <a href="README.ko.md">한국어</a>
</p>

---

Agent4Discord (A4D) is a self-hosted Discord bot that lets you interact with [Claude Code](https://docs.anthropic.com/en/docs/claude-code) through Discord channels. Each session maps to a dedicated channel, tool calls appear in threads, and permission requests show as interactive buttons.

**Your PC. Your bot. Your Claude Code sessions.**

## How It Works

<p align="center">
  <img src="https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/architecture.png" alt="Architecture" width="640">
</p>

1. You run the bot on your PC with your own Discord bot token
2. `/a4d init` sets up channels in your Discord server
3. Pick a working directory and start a Claude Code session
4. Chat with Claude through Discord — streaming, tool calls, and permissions all work

## Features

- **Directory Browser** — Navigate your filesystem with select menus, buttons, and create directories
- **Model & Permission Mode** — Choose opus/sonnet/haiku and permission level (default, auto-accept edits, full auto) when starting a session
- **Real-time Streaming** — Live-updating embeds for text output, thinking, and tool progress
- **Tool Call Threads** — Tool calls go to one thread per turn, attached to a short `🔧 Bash ×5 · Read` anchor message (no "started a thread" lines in the channel). `/a4d threads each` gives every call its own thread, `off` hides them. Inbox-polling calls (read-only tools mentioning `inbox`, or Bash `sleep`) go to a private `🔁 polling` thread instead
- **Permission Control** — Allow/Always Allow/Deny buttons only for risky calls (deletes, force push, installs, killing processes, secrets, unknown tools); everything else runs without asking
- **File Attachments** — Send files to Claude via Discord attachments, Claude can send files back
- **Completion Notification** — @mentions you when Claude finishes responding
- **Session Resume** — Resume CLI-created sessions or stopped sessions with `/a4d resume`
- **Resume Instructions** — After a bot restart, sessions resume on their own; if the session directory has `.claude/a4d-on-resume.md`, its text is sent to the session (e.g. to restart a background watch)
- **Session Lanes & Handoff** — Start a session with `너는 <session name>` to name it. `/a4d handoff` has Claude write a new note `.planning/handoff/YYYY-MM-DD-hhmm-<session name>.md` in the session directory (the folder is made if missing; one new file each time, never edited; the note says where the inbox and work log are). `/a4d clear` starts a fresh session in the same channel; a new session that opens with `너는 <session name>` reads the newest handoff of that name and reports before continuing. With `dir`, handoffs go to that folder instead (remembered per session directory) as `YYYY-MM-DD-hhmm-<session name>/` folders with `HANDOFF.md`, `INBOX.md` and `WORKLOG.md`. Handoffs left in the session directory itself are still found
- **Automatic Handoff** — When a named session is idle (turn over, no message waiting, also none the CLI still has queued, no background Bash or subagent) and its context use is at least `autoHandoffContextPct` (default 25%), the bot sends the same request as `/a4d handoff`; once that turn ends and the note is there it clears like `/a4d clear` and starts the new session with `너는 <session name>`. If another turn (a user or inbox message) ran after the request it does not clear and asks for a new note. It turns itself off for that session when no note comes, when a fresh session starts over the threshold (not counted when an open work note or a `/a4d next` message gives that first turn work to do), after 3 handoffs or 6 requests in an hour, or after an error. `/a4d handoff` turns it off for that session too, so the bot does not ask for a second note, and cancels a waiting `/a4d next`. Unnamed sessions are left alone. Over the threshold with background tasks still running, the bot tells the session once to wind down (`[A4D wind-down]`: start no new subagent or background task) and hands off when they are done: at the end of the turn the CLI runs for them, or after 10 s without any event from the CLI. The new session reports and stops; the line after `너는 <session name>` (typed, or a `/a4d next` message) is the user's instruction and is done after the report. `/a4d next` runs the same steps when the user asks, whatever the context use (also where the automatic handoff is off; not counted in the hourly limit); `/a4d handoff` and `/a4d clear` stay as they are
- **Work Notes** — A task that takes several sessions keeps one handoff note and one work note (`…-<session name>-작업.md`, next to the note). While the newest note's work note is open, `/a4d handoff` (without `dir`), `/a4d next` and the automatic handoff have the session append an entry to the work note instead of writing a new note (the automatic handoff checks that the file grew), and the new session reads the note and the last entry only, reports and goes on to the end point the note names when the user named it (`[사용자 MM-DD 원문]`; an end point the session only suggested, `[판단]`, is asked about instead). A `## 완료 YYYY-MM-DD` line outside code blocks closes it (also when the user stops the task: `(중단: …)`); the next handoff writes a new note. A session that writes a note at the start of such a task writes the empty work note with it. The format is in `rules/handoff.md`
- **Inbox Watch** — In a project with `.claude/a4d-inbox.json`, the bot watches the project's inbox folder for each named session and passes new message files addressed to that lane (path and first lines) to the session when it is idle. The watch survives restarts, resume and `/a4d clear`, so Claude needs no watch loop of its own; `/a4d inbox off` turns it off
- **Usage Tracker** — `#a4d-usage` channel shows session costs, tokens, and rate limits
- **Plugin Support** — Auto-loads your installed Claude Code plugins (skills, hooks)
- **CLI Interop** — Sessions share the same JSONL storage as the CLI

### Directory Browser
![Directory Browser](https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/screenshot-browser.png)

### Session with Streaming
![Session](https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/screenshot-session.png)

### Permission Request
![Permission](https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/screenshot-permission.png)

## Quick Start

### Prerequisites

- **Node.js** >= 20.x
- **Claude Code** authenticated (`claude login` or `ANTHROPIC_API_KEY`)
- **Discord bot token** ([create one here](https://discord.com/developers/applications))

### Setup

```bash
npx agent4discord@latest --setup
```

The setup wizard will:
1. Ask for your Discord bot token
2. Ask for your Client ID
3. Verify Message Content Intent is enabled
4. Generate an invite URL and open it in your browser

### Run

```bash
npx agent4discord@latest
```

### In Discord

1. Run `/a4d init` in your server
2. Go to `#a4d-session` and browse to a directory
3. Click **Session Start**, pick a model, and start chatting

## Commands

| Command | Description |
|---|---|
| `/a4d init` | Set up A4D channels in your server |
| `/a4d resume` | Resume a stopped session in the current channel |
| `/a4d model <opus\|sonnet\|haiku>` | Change model mid-session |
| `/a4d close` | Stop the session and delete the channel |
| `/a4d handoff [dir] [name]` | Ask Claude to write a new handoff note `.planning/handoff/YYYY-MM-DD-hhmm-<session name>.md` (with `dir`: a `YYYY-MM-DD-hhmm-<session name>/` folder with handoff note, inbox and work log) |
| `/a4d clear` | Start a fresh session in this channel (same folder, model and permissions, no history) |
| `/a4d next [message] [name]` | Handoff → clear → `너는 <session name>` in one go. A running turn and background tasks go first. `message` is passed to the new session on the line after `너는 <session name>` |
| `/a4d threads <turn\|each\|off>` | How tool calls are shown: one thread per turn (built-in default), one per call, or hidden |
| `/a4d inbox [on\|off\|status]` | The bot's watch of the project inbox for this lane (on by default; `on` re-reads the rules) |

## Channel Structure

```
A4D - General
├── #a4d-general      — Status messages
├── #a4d-session      — Directory browser & session start
└── #a4d-usage        — Usage & rate limit tracker

A4D - Sessions
├── #a4d-myproject    — Active session channel
└── #a4d-another      — Another session
```

## Configuration

Settings live in two places, so that each device can run its own bot and still behave the same way:

- `a4d.defaults.json` in the repository: behaviour shared by every device, kept in sync by git.
- `~/.agent4discord/config.json`: this device's bot (written by `--setup`). A behaviour setting here overrides the shared value on this device only. The token, client ID and owner IDs are never read from the shared file.

```json
// ~/.agent4discord/config.json
{
  "discordToken": "your-bot-token",
  "discordClientId": "your-client-id",
  "ownerIds": ["your-discord-user-id"]
}
```

```json
// a4d.defaults.json
{
  "claudeModel": "opus",
  "permissionMode": "default",
  "logLevel": "info",
  "maxSessionsPerUser": 100,
  "autoResumeSessions": true,
  "toolThreadMode": "off"
}
```

`maxSessionsPerUser` (built-in default 10) caps how many sessions one user can run at once (start, resume and fork). It is re-read on every session start, so no restart is needed.

`autoResumeSessions` (default true) resumes the session channels under `A4D - Sessions` when the bot starts again. Each channel gets a one-line notice of the outcome.

`autoHandoffContextPct` (default 25, 0 = off) is the context use in percent at which the automatic handoff starts (see Automatic Handoff above). A change takes effect when the bot starts again.

`toolThreadMode` (built-in default `turn`; `a4d.defaults.json` sets `off`, so tool calls are hidden) is the tool-thread mode new sessions start with; `/a4d threads` changes it per session and the choice survives a resume. The private polling thread needs the bot's **Create Private Threads** permission; without it polling calls fall back to the turn thread.

`deckCommand` (default empty, read from `config.json` only) is the path of muon-hmi's `deck`, a PC app that shows this device's Claude Code sessions on a board. When set, the bot runs `<deckCommand> agent-host <claude session id> ask` when it posts permission buttons, and `allow` or `deny` when the last open request of the channel is answered, so the board shows that the session waits for you. Calls the bot allows without asking are not reported. For a session named with "너는 <세션명>" the bot also runs `<deckCommand> agent-host <claude session id> name <session name>` at the start of every turn, when the session id changes and when the bot resumes the session (after a restart, `/a4d resume`), so the board shows the name instead of the folder. The bot does not wait for deck, and a missing or failing deck is only logged. Every session also starts with `DECK_AGENT_KIND=discord` in its environment, which deck's hook shows as the session's kind. The setting is read on each request; the environment variable needs a bot restart.

### Session rules

The bot appends rules to every Discord session's system prompt in this order, skipping missing files:

1. `rules/discord.md` and `rules/handoff.md` in the repository: rules shared by every device (talking in Discord, approvals, start and handover procedures, the handoff note format).
2. `~/.claude/modes/discord.md`: extra rules for this device only.
3. `<project>/.claude/modes/discord.md`: the project's own rules.

### Inbox rules (per project)

Projects that keep one message per file in an inbox folder put their routing rules in `<project>/.claude/a4d-inbox.json`:

```json
{
  "dir": ".planning/inbox",
  "default": { "include": ["*총괄*{lane}*.md", "*총괄*-전레인-*.md"] },
  "lanes": {
    "증류-총괄": { "include": ["*.md"], "exclude": ["*총괄*"] },
    "증류-데이터셋": { "match": "데이터셋" }
  }
}
```

`dir` is relative to the session directory. `default` applies to every lane; `{lane}` stands for the lane's `match` (default: the session name). A `lanes.<session name>` entry replaces the default `include`/`exclude`. Patterns are file-name globs (`*`, `?`); `README.md` is never a message. Files the session wrote itself are skipped. After changing the file, run `/a4d inbox on` in the session to re-read it. Remove the project's own inbox watch loop from its instructions (CLAUDE.md, `.claude/a4d-on-resume.md`) once the bot watches; the bot also tells the session not to start one.

#### Session roster

A `## 세션` section in the inbox folder's `README.md` is the project's session roster: one lane per line, with its previous names when it was renamed. The project's hub session keeps it.

```markdown
## 세션
- 증류-총괄: 레인 조율, 사용자 보고
- 증류-데이터셋: 코퍼스 수집·검증 (이전: 데이터셋)
```

When `너는 <session name>` names a lane the roster does not list, the bot warns in the channel; for a previous name it gives the current one.

With `roster` in `.claude/a4d-inbox.json` instead of glob rules, the roster decides which lane gets a file:

```json
{ "dir": ".planning/inbox", "roster": { "hub": "증류-총괄", "everyone": ["전레인"] } }
```

File names read as `YYYY-MM-DD[-HHMM]-<sender>-<recipient>…-<title>.md`: the first word after the date and time is the sender, and later words equal to a session name or previous name in the roster are recipients (a name with `-` such as `esptts-총괄` counts as one). The hub lane gets every file it did not send; another lane gets a file that names it as a recipient or has an `everyone` word (default `전레인`). Without `hub`, the hub is the lane named or formerly named `총괄`. The roster is read when the watch starts, so run `/a4d inbox on` after changing it.

## Development

```bash
git clone https://github.com/raravel/Agent4Discord.git
cd Agent4Discord
npm install

# Dev mode with auto-reload
npx tsx watch src/cli.ts

# Type check
npx tsc --noEmit
```

## Project Structure

```
src/
├── cli.ts                    # Entry point
├── setup.ts                  # Interactive setup wizard
├── config.ts                 # Config loading (~/.agent4discord/)
├── bot.ts                    # Discord client & event handlers
├── guild.ts                  # Guild config persistence
├── commands/
│   ├── index.ts              # Slash command registry
│   ├── init.ts               # /a4d init
│   ├── resume.ts             # /a4d resume
│   ├── model.ts              # /a4d model
│   ├── close.ts              # /a4d close
│   ├── handoff.ts            # /a4d handoff
│   ├── clear.ts              # /a4d clear
│   ├── next.ts               # /a4d next
│   ├── threads.ts            # /a4d threads
│   └── inbox.ts              # /a4d inbox
├── interactions/
│   ├── index.ts              # Interaction router
│   ├── directoryBrowser.ts   # Directory browser UI
│   └── permissionHandler.ts  # Allow/Always Allow/Deny buttons
├── sessions/
│   ├── sessionManager.ts     # SDK query() lifecycle
│   ├── sessionStore.ts       # Session persistence
│   ├── eventHandler.ts       # SDK events → Discord
│   ├── inboxConfig.ts        # .claude/a4d-inbox.json lane rules
│   ├── inboxWatch.ts         # Project inbox → session
│   ├── streamHandler.ts      # Streaming text/thinking embeds
│   ├── toolProgress.ts       # Tool execution progress
│   └── usageTracker.ts       # Rate limit & cost tracking
├── tools/
│   └── discordTools.ts       # MCP tools for Discord (file attachments)
├── formatters/
│   ├── embedBuilder.ts       # Discord embeds
│   ├── chunker.ts            # Message chunking
│   └── toolFormatter.ts      # Tool-specific formatting
└── utils/
    ├── filesystem.ts         # Directory listing
    ├── attachments.ts        # Discord attachment processing
    ├── plugins.ts            # Plugin auto-loader
    └── logger.ts             # Logging
```

## License

MIT
