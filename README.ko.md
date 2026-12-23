<p align="center">
  <img src="https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/banner.png" alt="Agent4Discord" width="640">
</p>

<p align="center">
  <strong>Discord를 통한 원격 Claude Code 세션</strong>
</p>

<p align="center">
  <a href="README.md">English</a>
</p>

---

Agent4Discord (A4D)는 [Claude Code](https://docs.anthropic.com/en/docs/claude-code)를 Discord 채널에서 사용할 수 있게 해주는 셀프호스트 Discord 봇입니다. 각 세션은 전용 채널에 매핑되고, 도구 호출은 스레드에 표시되며, 권한 요청은 인터랙티브 버튼으로 나타납니다.

**내 PC. 내 봇. 내 Claude Code 세션.**

## 동작 방식

<p align="center">
  <img src="https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/architecture.png" alt="아키텍처" width="640">
</p>

1. 본인의 Discord 봇 토큰으로 PC에서 봇을 실행
2. `/a4d init`으로 Discord 서버에 채널 구조 생성
3. 작업 디렉토리를 선택하고 Claude Code 세션 시작
4. Discord에서 Claude와 대화 — 스트리밍, 도구 호출, 권한 승인 모두 지원

## 주요 기능

- **디렉토리 브라우저** — 셀렉트 메뉴와 버튼으로 파일시스템 탐색, 디렉토리 생성 지원
- **모델 & 권한 모드** — 세션 시작 시 opus/sonnet/haiku와 권한 수준 (기본, 편집 자동승인, 전체 자동) 선택
- **실시간 스트리밍** — 텍스트 출력, 생각, 도구 진행률을 라이브 업데이트 임베드로 표시
- **도구 호출 스레드** — 도구 호출은 턴마다 스레드 하나로 모이고, 짧은 `🔧 Bash ×5 · Read` 앵커 메시지에 붙음(채널에 "스레드를 시작하셨어요" 줄이 생기지 않음). `/a4d threads each` 는 호출마다 스레드, `off` 는 숨김. 인박스 폴링(`inbox`를 보는 읽기 전용 도구나 Bash `sleep`)은 비공개 `🔁 polling` 스레드로 감
- **권한 제어** — 위험한 호출(삭제, force push, 설치, 프로세스 종료, 비밀 파일, 모르는 도구)에만 Allow/Always Allow/Deny 버튼, 나머지는 묻지 않고 실행
- **파일 첨부** — Discord 첨부파일로 Claude에 파일 전송, Claude도 파일 전송 가능
- **완료 알림** — Claude 응답 완료 시 @mention으로 알림
- **세션 재개** — CLI에서 만든 세션이나 중단된 세션을 `/a4d resume`으로 재개
- **재개 지시** — 봇이 다시 켜지면 세션을 자동으로 이어받고, 세션 디렉토리에 `.claude/a4d-on-resume.md`가 있으면 그 내용을 세션에 보냄 (예: 백그라운드 감시 다시 켜기)
- **세션 레인 & 인계** — 세션을 `너는 <세션명>` 으로 시작하면 그 이름이 붙음. `/a4d handoff` 는 Claude 가 세션 디렉토리의 `.planning/handoff/YYYY-MM-DD-hhmm-<세션명>.md` 에 새 인계 노트를 쓰게 함(폴더가 없으면 만듦, 매번 새 파일, 고치지 않음, 인박스·작업로그 위치는 노트에 적음). `/a4d clear` 로 같은 채널에서 새 세션을 열고, 새 세션이 `너는 <세션명>` 으로 시작하면 그 이름의 최신 인계를 읽고 보고한 뒤 이어감. `dir` 옵션을 주면 그 폴더(세션 디렉토리별로 기억)에 `YYYY-MM-DD-hhmm-<세션명>/` 폴더를 만들고 `HANDOFF.md`(인계 노트), `INBOX.md`(인박스), `WORKLOG.md`(작업 로그)를 씀. 세션 디렉토리 바로 아래에 남아 있는 예전 인계도 계속 찾음
- **자동 인계** — 이름 붙은 세션이 쉬고 있을 때(턴 끝, 대기 메시지 없음, CLI 에 줄 서 있는 메시지도 없음, 백그라운드 Bash·하위 에이전트 없음) 컨텍스트 사용이 `autoHandoffContextPct`(기본 25 %) 이상이면 봇이 `/a4d handoff` 와 같은 인계 요청을 보내고, 그 턴이 끝나 노트가 생긴 것을 확인하면 `/a4d clear` 처럼 비운 뒤 새 세션을 `너는 <세션명>` 으로 시작함. 인계 요청 뒤 다른 턴(사용자·인박스 메시지)이 돌았으면 비우지 않고 노트를 새로 받음. 노트가 안 생기거나, 새 세션 시작만으로 문턱을 넘거나(열린 인계작업노트나 `/a4d next` 의 `message` 로 첫 턴에 할 일이 있으면 세지 않음), 한 시간에 인계 3 번·요청 6 번을 넘거나, 오류가 나면 그 세션에서는 끔. `/a4d handoff` 를 쓰면 노트를 두 번 받지 않도록 그 세션의 자동 인계를 끄고, 기다리던 `/a4d next` 도 취소함. 이름 없는 세션은 건드리지 않음. 문턱을 넘었는데 백그라운드 작업이 돌고 있으면 세션에 정리 모드(`[A4D wind-down]`: 새 서브에이전트·백그라운드 작업을 띄우지 말 것)를 한 번 알리고, 작업이 끝난 뒤 인계함(그 끝에 CLI 가 도는 턴이 끝날 때, 또는 CLI 가 10 초 동안 조용할 때). 새 세션은 시작 보고만 하고 멈춤. `너는 <세션명>` 다음 줄(직접 쳤든 `/a4d next` 의 `message` 든)은 사용자 지시로 보고 보고 뒤에 함. `/a4d next` 는 같은 순서를 컨텍스트 사용과 상관없이 사용자가 부를 때 하며(자동 인계가 꺼진 세션에서도 됨, 한 시간 제한에 세지 않음), `/a4d handoff` 와 `/a4d clear` 는 그대로 따로 쓸 수 있음
- **인계작업노트** — 여러 세션에 걸치는 작업은 인계 노트 하나와 인계작업노트(`…-<세션명>-작업.md`, 인계 노트 옆) 하나만 씀. 가장 최근 인계 노트의 인계작업노트가 열려 있으면 `/a4d handoff`(`dir` 없이), `/a4d next`, 자동 인계는 새 노트 대신 인계작업노트 맨 아래에 항목을 덧붙이게 하고(자동 인계는 파일이 커진 것으로 확인), 새 세션은 인계 노트와 마지막 항목만 읽고 보고한 뒤, 끝나는 지점이 사용자 원문(`[사용자 MM-DD 원문]`)이면 거기까지 이어 함(`[판단]` 이면 이어 하지 않고 물음). 코드 블록 밖의 `## 완료 YYYY-MM-DD` 줄이 생기면 닫힌 것으로 보고(사용자가 작업을 멈춘 때도 `(중단: …)` 으로 닫음) 다음 인계는 새 노트로 함. 작업을 시작하며 인계 노트를 쓰는 세션은 빈 인계작업노트도 같이 만듦. 형식은 `rules/handoff.md`
- **인박스 감시** — 프로젝트에 `.claude/a4d-inbox.json` 이 있으면 봇이 이름 붙은 세션마다 프로젝트 인박스 폴더를 감시하고, 그 레인 앞으로 온 새 메시지 파일(경로와 앞부분)을 세션이 한가할 때 전해 줌. 재시작·재개·`/a4d clear` 뒤에도 이어지므로 Claude 가 감시 루프를 따로 돌릴 필요가 없음. `/a4d inbox off` 로 끔
- **사용량 트래커** — `#a4d-usage` 채널에서 세션 비용, 토큰, 속도 제한 표시
- **플러그인 지원** — 설치된 Claude Code 플러그인 (스킬, 훅) 자동 로드
- **CLI 연동** — CLI와 동일한 JSONL 저장소를 공유하여 세션 호환

### 디렉토리 브라우저
![디렉토리 브라우저](https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/screenshot-browser.png)

### 세션 스트리밍
![세션](https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/screenshot-session.png)

### 권한 요청
![권한](https://raw.githubusercontent.com/raravel/Agent4Discord/main/docs/images/screenshot-permission.png)

## 빠른 시작

### 사전 요구사항

- **Node.js** >= 20.x
- **Claude Code** 인증 완료 (`claude login` 또는 `ANTHROPIC_API_KEY`)
- **Discord 봇 토큰** ([여기서 생성](https://discord.com/developers/applications))

### 설정

```bash
npx agent4discord@latest --setup
```

설정 마법사가 안내합니다:
1. Discord 봇 토큰 입력
2. Client ID 입력
3. Message Content Intent 활성화 확인
4. 초대 URL 생성 및 브라우저 열기

### 실행

```bash
npx agent4discord@latest
```

### Discord에서

1. 서버에서 `/a4d init` 실행
2. `#a4d-session`에서 디렉토리 탐색
3. **Session Start** 클릭, 모델 선택, 대화 시작

## 명령어

| 명령어 | 설명 |
|---|---|
| `/a4d init` | 서버에 A4D 채널 구조 생성 |
| `/a4d resume` | 현재 채널에서 중단된 세션 재개 |
| `/a4d model <opus\|sonnet\|haiku>` | 세션 중 모델 변경 |
| `/a4d close` | 세션 종료 및 채널 삭제 |
| `/a4d handoff [dir] [name]` | Claude 에게 새 인계 노트 `.planning/handoff/YYYY-MM-DD-hhmm-<세션명>.md` 작성을 요청 (`dir` 을 주면 그 안에 `YYYY-MM-DD-hhmm-<세션명>/` 폴더를 만들고 인계 노트·인박스·작업 로그) |
| `/a4d clear` | 이 채널에서 새 세션 시작 (같은 폴더·모델·권한, 대화 기록 없음) |
| `/a4d next [message] [name]` | 인계 → 비우기 → `너는 <세션명>` 을 한 번에. 턴이 돌고 있으면 끝난 뒤, 백그라운드 작업이 있으면 끝난 뒤에 함. `message` 는 새 세션에 `너는 <세션명>` 다음 줄로 전함 |
| `/a4d threads <turn\|each\|off>` | 도구 호출 표시 방식: 턴마다 스레드 하나(코드 기본), 호출마다 하나, 숨김 |
| `/a4d inbox [on\|off\|status]` | 이 레인의 프로젝트 인박스 감시 켜기·끄기·상태 (기본 켜짐, `on` 은 규칙을 다시 읽음) |

## 채널 구조

```
A4D - General
├── #a4d-general      — 상태 메시지
├── #a4d-session      — 디렉토리 브라우저 & 세션 시작
└── #a4d-usage        — 사용량 & 속도 제한 트래커

A4D - Sessions
├── #a4d-myproject    — 활성 세션 채널
└── #a4d-another      — 다른 세션
```

## 설정 파일

설정은 두 곳에 나뉩니다. 기기마다 봇이 따로 있어도 같은 규칙으로 움직이게 하기 위해서입니다.

- 레포의 `a4d.defaults.json`: 모든 기기가 함께 쓰는 동작 설정입니다. git 으로 같아집니다.
- `~/.agent4discord/config.json`: 이 기기의 봇(`--setup` 이 씁니다)입니다. 여기에 동작 설정을 적으면 이 기기에서만 공통 값을 덮어씁니다. 토큰·clientId·ownerIds 는 공통 파일에 적어도 읽지 않습니다.

```json
// ~/.agent4discord/config.json
{
  "discordToken": "봇-토큰",
  "discordClientId": "클라이언트-ID",
  "ownerIds": ["디스코드-사용자-ID"]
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

`maxSessionsPerUser`(코드 기본 10)는 한 사용자가 동시에 띄울 수 있는 세션 수입니다(시작·재개·fork 공통). 세션을 시작할 때마다 다시 읽으므로 봇을 재시작하지 않아도 됩니다.

`autoResumeSessions`(기본 true)는 봇이 다시 켜질 때 `A4D - Sessions` 의 세션 채널을 자동으로 이어받을지입니다. 결과는 각 채널에 한 줄로 남습니다.

`autoHandoffContextPct`(기본 25, 0 이면 끔)는 자동 인계를 시작하는 컨텍스트 사용 % 입니다(위 '자동 인계'). 바꾸면 봇을 다시 켜야 적용됩니다.

`toolThreadMode`(코드 기본 `turn`, `a4d.defaults.json` 은 `off` 라 도구 호출을 숨김)는 새 세션의 도구 스레드 모드입니다. `/a4d threads` 로 세션별로 바꾸며 재개 후에도 유지됩니다. 비공개 폴링 스레드에는 봇의 **비공개 스레드 만들기** 권한이 필요하고, 없으면 폴링 호출도 턴 스레드로 갑니다.

`deckCommand`(기본 빈 값, `config.json` 에서만 읽음)는 muon-hmi 의 `deck`(이 기기의 Claude Code 세션 상태를 보드에 보이는 PC 앱) 경로입니다. 적어 두면 봇이 승인 버튼을 올릴 때 `<deckCommand> agent-host <Claude 세션 id> ask` 를, 그 채널에 열린 마지막 요청에 답이 오면 `allow` 나 `deny` 를 불러서 보드에 "입력 대기"가 보입니다. 묻지 않고 허용한 호출은 알리지 않습니다. "너는 <세션명>"으로 이름을 받은 세션은 턴을 시작할 때마다, 세션 id 가 바뀔 때, 그리고 봇이 세션을 이어받을 때(재시작 뒤, `/a4d resume`) `<deckCommand> agent-host <Claude 세션 id> name <세션명>` 도 불러서 보드에 폴더 이름 대신 세션명이 보입니다. 봇은 deck 을 기다리지 않고, deck 이 없거나 실패하면 로그만 남깁니다. 모든 세션은 환경 변수 `DECK_AGENT_KIND=discord` 를 달고 시작하며 deck 의 훅이 이것을 세션 종류로 보입니다. 설정은 요청마다 다시 읽고, 환경 변수는 봇을 다시 띄워야 들어갑니다.

### 세션 규칙

봇은 Discord 세션의 시스템 프롬프트에 규칙을 이 순서로 붙입니다. 없는 파일은 건너뜁니다.

1. 레포의 `rules/discord.md`, `rules/handoff.md`: 모든 기기가 함께 쓰는 규칙(소통, 승인, 시작·넘기기 절차, 인계 노트 형식)입니다.
2. `~/.claude/modes/discord.md`: 이 기기에만 더할 규칙입니다.
3. `<프로젝트>/.claude/modes/discord.md`: 그 프로젝트의 규칙입니다.

### 인박스 규칙 (프로젝트별)

인박스 폴더에 메시지를 파일 하나씩 두는 프로젝트는 `<프로젝트>/.claude/a4d-inbox.json` 에 받는 규칙을 적습니다:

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

`dir` 은 세션 디렉토리 기준입니다. `default` 는 모든 레인에 쓰이고 `{lane}` 자리에는 레인의 `match`(기본: 세션명)가 들어갑니다. `lanes.<세션명>` 항목의 `include`/`exclude` 가 기본 규칙을 대신합니다. 패턴은 파일명 glob(`*`, `?`)이고 `README.md` 는 메시지로 치지 않습니다. 세션이 직접 쓴 파일은 건너뜁니다. 파일을 고친 뒤에는 그 세션에서 `/a4d inbox on` 으로 다시 읽습니다. 봇이 감시하기 시작하면 프로젝트 지침(CLAUDE.md, `.claude/a4d-on-resume.md`)의 인박스 감시 루프는 지우세요. 봇도 세션에 따로 띄우지 말라고 알립니다.

#### 세션 명부

인박스 폴더의 `README.md` 에 `## 세션` 절을 두면 봇이 그것을 세션 명부로 읽습니다. 한 줄에 레인 하나이고, 이름이 바뀐 레인은 이전 이름을 남깁니다. 프로젝트의 총괄 세션이 관리합니다.

```markdown
## 세션
- 증류-총괄: 레인 조율, 사용자 보고
- 증류-데이터셋: 코퍼스 수집·검증 (이전: 데이터셋)
```

`너는 <세션명>` 의 이름이 명부에 없으면 채널에 경고하고, 이전 이름이면 지금 이름을 알려 줍니다.

`.claude/a4d-inbox.json` 에 glob 규칙 대신 `roster` 를 적으면 명부로 받는 레인을 정합니다:

```json
{ "dir": ".planning/inbox", "roster": { "hub": "증류-총괄", "everyone": ["전레인"] } }
```

파일명은 `YYYY-MM-DD[-HHMM]-<보낸이>-<받는이>…-<제목>.md` 로 읽습니다. 날짜·시각 뒤 첫 낱말이 보낸이이고, 그 뒤 낱말 중 명부의 세션명이나 이전 이름과 똑같은 것이 받는이입니다(`esptts-총괄` 처럼 `-` 가 든 이름도 한 이름). hub 레인은 자기가 보내지 않은 파일을 모두 받고, 다른 레인은 받는이에 자기가 있거나 `everyone` 낱말(기본 `전레인`)이 있으면 받습니다. `hub` 를 비우면 이름이나 이전 이름이 `총괄` 인 레인입니다. 명부는 감시를 시작할 때 읽으니 명부를 고친 뒤에는 `/a4d inbox on` 으로 다시 읽습니다.

## 개발

```bash
git clone https://github.com/raravel/Agent4Discord.git
cd Agent4Discord
npm install

# 자동 리로드 개발 모드
npx tsx watch src/cli.ts

# 타입 체크
npx tsc --noEmit
```

## 라이선스

MIT
