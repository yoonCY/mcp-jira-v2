# 🔷 On-Prem Jira MCP Server v2

> **개발팀의 수동 Jira 업데이트를 원천 차단하는 온프레미스 전용 워크플로우 자동화 엔진**  
> Atlassian Jira Data Center / Server 환경 전용 | 외부 망 제로(Zero External Traffic)

[![버전](https://img.shields.io/badge/version-2.0.0-blue)](./package.json)
[![Node](https://img.shields.io/badge/node-%3E%3D18-green)](https://nodejs.org)
[![라이선스](https://img.shields.io/badge/license-Proprietary-red)](#-라이선스)
[![MCP](https://img.shields.io/badge/MCP-Compatible-purple)](https://modelcontextprotocol.io)

---

## 왜 이 제품이 필요한가?

| 기존 문제 (Before) | 도입 후 변화 (After) |
|---|---|
| 코드는 완성됐는데 Jira 티켓 상태 업데이트 누락 | PR 머지 시 Jira 자동 `Done` 처리 |
| 수동 상태 변경으로 PM과 진행 현황 공유 어려움 | 실시간 자동 동기화로 투명한 현황 공유 |
| 작업 완료 후 다음 할 일 찾는 시간 낭비 | `complete_and_start_next` 한 명령으로 즉시 시작 |
| 외부 SaaS AI 도구 도입 시 코드/문서 유출 우려 | 사내망 100% 격리 운영, 외부 트래픽 제로 |

---

## 📦 아키텍처 개요

```
┌──────────────────────────────────────────────────────────┐
│                  AI 에이전트 (Claude, Copilot 등)          │
│                  MCP Client (VS Code, Cursor 등)           │
└─────────────────────┬────────────────────────────────────┘
                      │ MCP Protocol (stdio)
┌─────────────────────▼────────────────────────────────────┐
│           On-Prem Jira MCP Server v2                      │
│                                                           │
│  ┌─────────────┐  ┌──────────────────┐  ┌─────────────┐  │
│  │ Core Tools  │  │ Workflow Tools    │  │ Git Webhook │  │
│  │─────────────│  │──────────────────│  │─────────────│  │
│  │search_issues│  │complete_issue    │  │ POST /hook  │  │
│  │create_issue │  │start_work        │  │ HMAC Verify │  │
│  │transition   │  │complete_and_next │  │ → Done Auto │  │
│  │add_comment  │  └──────────────────┘  └─────────────┘  │
│  └─────────────┘                                          │
│                                                           │
│  ┌─────────────────────┐  ┌────────────────────────────┐  │
│  │ Security Layer       │  │ Jira Connector              │  │
│  │─────────────────────│  │────────────────────────────│  │
│  │ Permission Guard     │  │ PAT / Basic Auth            │  │
│  │ Audit Logger (JSONL) │  │ Error Interceptor           │  │
│  └─────────────────────┘  └────────────────────────────┘  │
└──────────────────────────────────────────────────────────┘
                      │ REST API (사내망 전용)
┌─────────────────────▼────────────────────────────────────┐
│           Jira Data Center / Server (On-Premise)          │
└──────────────────────────────────────────────────────────┘
```

---

## 🗂️ 프로젝트 구조

```
mcp-jira-v2/
├── src/
│   ├── core/
│   │   ├── mcp.server.ts       # MCP 서버 + Tool 라우터
│   │   └── git.webhook.ts      # Git 머지 이벤트 수신 (HTTP)
│   ├── connectors/
│   │   └── jira.connector.ts   # Jira REST API 클라이언트 (PAT/Basic)
│   ├── tools/
│   │   ├── jira.tools.ts       # Core Tools (search, create, transition, comment)
│   │   └── workflow.tools.ts   # Workflow Automation (complete, start_work, next)
│   ├── security/
│   │   ├── audit.log.ts        # 감사 로그 (JSONL, append-only)
│   │   └── permission.guard.ts # 읽기/쓰기/웹훅 권한 토글
│   ├── config/
│   │   └── env.ts              # Zod 기반 환경 변수 런타임 검증
│   └── index.ts                # 애플리케이션 진입점
├── scripts/
│   └── pre-install.sh          # 사전 설치 환경 검증 스크립트
├── logs/                       # 감사 로그 저장 (날짜별 JSONL)
├── .env.example                # 환경 변수 템플릿
├── Dockerfile
├── docker-compose.yml
└── README.md
```

---

## 🛠️ Available Tools (MCP Tool 목록)

### Core Tools — 기본 Jira 작업

| Tool | 설명 | 권한 |
|---|---|---|
| `search_issues` | JQL로 이슈 검색 | 읽기 |
| `create_issue` | 새 이슈 생성 | ⚠️ 쓰기 |
| `transition_issue` | 이슈 상태 변경 | ⚠️ 쓰기 |
| `add_comment` | 이슈에 댓글 추가 | ⚠️ 쓰기 |
| `update_comment` | 이슈의 기존 댓글 수정 | ⚠️ 쓰기 |

### Workflow Automation Tools — 핵심 자동화 🚀

| Tool | 설명 | 권한 |
|---|---|---|
| `complete_issue` | 이슈 완료 처리 (Done + 코멘트 자동 추가) | ⚠️ 쓰기 |
| `start_work` | 이슈 시작 처리 (In Progress + 자동 할당) | ⚠️ 쓰기 |
| `complete_and_start_next` | 현재 완료 → 다음 이슈 자동 시작 | ⚠️ 쓰기 |

> ⚠️ 쓰기 권한 요구 Tool은 `.env`의 `ALLOW_WRITE_OPERATIONS=true` 설정 시에만 동작합니다.

### Git Webhook — 자동 완료 트리거

PR/MR 머지 이벤트를 수신하여 브랜치명·PR 제목에서 Jira 이슈 키(`PROJ-123`)를 자동 파싱하고 Done으로 전환합니다.

```
# 지원되는 브랜치 명명 규칙
feat/PROJ-123-add-login-feature  → PROJ-123 자동 완료
fix/SCRUM-456                   → SCRUM-456 자동 완료
```

지원 플랫폼: GitHub, GitLab, Bitbucket Server (HMAC 서명 검증 지원)

---

## 🚀 빠른 시작

### 방법 1: Docker (권장)

```bash
# 1. 저장소 클론
git clone https://github.com/your-org/mcp-jira-v2.git
cd mcp-jira-v2

# 2. 사전 설치 검증 (선택 사항)
bash scripts/pre-install.sh

# 3. 환경 변수 설정
cp .env.example .env
# → .env 파일을 편집기로 열어 Jira 접속 정보 입력

# 4. 컨테이너 실행
docker-compose up -d

# 5. 로그 확인
docker-compose logs -f
```

### 방법 2: 로컬 직접 실행 (Node.js v18+)

```bash
# 의존성 설치 (pnpm 권장)
pnpm install

# 개발 서버 (watch mode)
pnpm dev

# 프로덕션 빌드 및 실행
pnpm build && pnpm start
```

---

## ⚙️ 환경 변수 설정

`.env.example`을 복사하여 `.env`를 생성하고 아래 항목을 설정합니다.

```bash
cp .env.example .env
```

### 필수 설정

| 변수 | 설명 | 예시 |
|---|---|---|
| `JIRA_HOST` | Jira 서버 주소 | `https://jira.company.com` |
| `JIRA_API_TOKEN` | PAT 또는 API 토큰 | `ATBBxxxxxx` |
| `JIRA_AUTH_TYPE` | 인증 방식 (`basic` or `pat`) | `pat` |
| `JIRA_USERNAME` | Basic 인증 시 사용자명 | `john.doe` |

### 보안 토글 (기본값: 읽기 전용)

| 변수 | 기본값 | 설명 |
|---|---|---|
| `ALLOW_WRITE_OPERATIONS` | `false` | `true`로 설정 시 쓰기 Tool 활성화 |
| `ALLOW_GIT_WEBHOOK` | `false` | `true`로 설정 시 Git Webhook 수신 활성화 |
| `WEBHOOK_SECRET` | 없음 | Webhook HMAC 서명 검증 시크릿 |

### 자동화 기본값

| 변수 | 설명 |
|---|---|
| `JIRA_DEFAULT_ASSIGNEE` | `start_work` 시 기본 담당자 계정명 |
| `WEBHOOK_PORT` | Webhook HTTP 서버 포트 (기본: `3001`) |

---

## 🔐 보안 아키텍처

### 1. 읽기 전용 기본 정책
`ALLOW_WRITE_OPERATIONS=false`(기본값)로 설정 시, 모든 쓰기 Tool이 차단됩니다.  
CISO 승인 후 명시적으로 활성화하는 구조입니다.

### 2. 감사 로그 (Audit Log)
모든 쓰기 작업은 `logs/audit-YYYY-MM-DD.jsonl`에 불변(append-only) 기록됩니다.

```jsonl
{"timestamp":"2026-04-13T...","action":"COMPLETE_ISSUE","issueKey":"PROJ-123","actor":"mcp-client","result":"SUCCESS"}
{"timestamp":"2026-04-13T...","action":"GIT_WEBHOOK_RECEIVED","actor":"git-webhook","result":"SUCCESS"}
```

### 3. Webhook HMAC 서명 검증
`WEBHOOK_SECRET` 설정 시, GitHub/GitLab 표준 HMAC-SHA256 방식으로 요청을 검증합니다.  
위조된 웹훅 요청을 차단합니다.

### 4. 외부 트래픽 제로
이 서버는 외부 API, LLM 서비스, 클라우드와 일절 통신하지 않습니다.  
모든 데이터는 사내망에 완전히 격리됩니다.

> **CISO 한 줄 요약:**  
> "귀사 코드와 Jira 데이터는 사내망 밖으로 단 1바이트도 나가지 않습니다."

---

## 🔗 MCP 클라이언트 연동

### Claude Desktop / Cursor / VS Code

`mcp_settings.json` 또는 `claude_desktop_config.json`에 추가:

```json
{
  "mcpServers": {
    "jira": {
      "command": "docker",
      "args": ["exec", "-i", "mcp-jira-v2", "node", "dist/index.js"],
      "env": {}
    }
  }
}
```

또는 로컬 직접 실행 시:

```json
{
  "mcpServers": {
    "jira": {
      "command": "node",
      "args": ["D:/projects/mcp-jira-v2/dist/index.js"],
      "env": {
        "JIRA_HOST": "https://jira.company.com",
        "JIRA_API_TOKEN": "your_token",
        "JIRA_AUTH_TYPE": "pat",
        "ALLOW_WRITE_OPERATIONS": "true"
      }
    }
  }
}
```

---

## 🔗 Git Webhook 연동

### GitHub

1. Repository → Settings → Webhooks → Add webhook
2. Payload URL: `http://your-server:3001/webhook`
3. Content type: `application/json`
4. Secret: `.env`의 `WEBHOOK_SECRET` 값과 동일하게 입력
5. Events: **Pull requests** 선택

### GitLab

1. Project → Settings → Webhooks
2. URL: `http://your-server:3001/webhook`
3. Secret Token: `.env`의 `WEBHOOK_SECRET` 값
4. Trigger: **Merge request events** 체크

### Bitbucket Server

1. Repository → Repository settings → Webhooks → Create webhook
2. URL: `http://your-server:3001/webhook`
3. Events: **Pull Request Merged** 선택

---

## 💡 사용 예시 (AI 에이전트 활용)

```
# AI 에이전트에게 말하기:

"PROJ-123 작업 완료 처리해줘"
→ complete_issue("PROJ-123") 실행
→ Done 전환 + 자동 완료 댓글

"PROJ-123 끝내고 다음 할 일 시작해줘"
→ complete_and_start_next("PROJ-123") 실행
→ PROJ-123 Done + 다음 우선순위 이슈 자동 시작

"이번 스프린트에서 내가 해야 할 작업 목록 보여줘"
→ search_issues(jql: 'assignee = currentUser() AND sprint in openSprints() AND status != Done')

"PROJ-456 작업 시작할게"
→ start_work("PROJ-456")
→ In Progress 전환 + 자동 담당자 할당
```

---

## 📈 제품 로드맵

### ✅ v2.0.0 (현재) — Core Automation MVP
- MCP Tool 7종 (Core 4 + Workflow 3) 구현 완료
- Git Webhook 연동 (자동 Done 처리, HMAC-SHA256 검증) 기능 완료
- 불변성 감사 로그 (JSONL) + 권한 가드(Permission Guard) 완료
- 다단계 빌드(Multi-stage) Docker 지원 및 배포 아키텍처 채택
- 시스템 코드 구조 완전 모듈화 (`/connectors`, `/tools`, `/core`, `/security`)

### 🏃 현재 진행 상황 (2026.04.13 기준)
- **수행 완료:** PAT / Basic Auth 인증 듀얼 지원 기반 `jira.connector.ts` 작성, 핵심 자동화 Tool (`complete_issue`, `start_work`, `complete_and_start_next`) 작성, `git.webhook.ts` 적용 완료 및 `handoff.md` 문서화.
- **예정된 작업:** 구버전 레거시 파일(`better-sqlite3`, `src/db`, `src/jira`) 완전 제거, 공개키 기반 라이선스 발급/검증 시스템 연동 고도화, PR 머지 확인 및 pnpm 모듈 재정비.

### 🔜 v2.1.0 — 라이선스 & 배포 시스템
- 공개키 인증 기반 라이선스 발급 (웹사이트 연동)
- 설치 전 pre-install 스크립트 고도화
- 라이선스 유효성 검증

### 🔮 v3.0.0 — Confluence 연동
- 사내 문서 기반 RAG 컨텍스트 제공
- 이슈 생성 시 관련 문서 자동 연결

---

## 🛡️ 라이선스

이 소프트웨어는 **Proprietary 라이선스**로 배포됩니다.

- ✅ 라이선스 계약 고객사 내부 사용 허용
- ❌ 재배포, 복제, 외부 공개 금지
- 라이선스 구매 및 문의: [라이선스 발급 사이트 링크 예정]

---

## 🤝 지원 및 문의

- 기술 지원: 라이선스 발급 사이트를 통한 티켓 제출
- 긴급 장애: 계약서에 기재된 지원 채널 이용

---

*On-Prem Jira MCP Server v2 — 개발자는 코딩만, 관리는 시스템이 알아서.*
