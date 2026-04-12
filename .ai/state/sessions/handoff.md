# 📄 작업 인수인계서 (Handover Report)

## 1. 작업 개요 (Overview)

- **작업명/목표:** On-Prem Jira MCP Server v2 — MVP 전체 리팩토링 및 아키텍처 재설계
  - 모듈화된 디렉토리 구조로 전환 (`/connectors`, `/tools`, `/core`, `/security`)
  - Workflow Automation Layer 신규 구현 (`complete_issue`, `start_work`, `complete_and_start_next`)
  - Git Webhook 시스템 구현 (PR 머지 → Jira 자동 Done 전환)
  - 감사 로그 + 권한 가드 보안 레이어 구현
  - README 전면 재작성
- **수행 기간:** 2026-04-13

## 2. 완료된 작업 (Completed Tasks)

- **[아키텍처 재설계]** MVP 프롬프트 기반으로 전체 디렉토리 구조를 `/connectors`, `/tools`, `/core`, `/security` 레이어로 분리
- **[jira.connector.ts]** PAT(Bearer) / Basic Auth 듀얼 지원, 에러 인터셉터, 연결 테스트 함수 구현
- **[jira.tools.ts]** Core 4종 Tool: `search_issues`, `create_issue`, `transition_issue`, `add_comment` (권한 가드 적용)
- **[workflow.tools.ts]** 핵심 자동화 3종: `complete_issue`, `start_work`, `complete_and_start_next` 구현
  - `complete_and_start_next`: 현재 이슈 완료 후 JQL로 다음 우선순위 이슈 자동 시작
- **[git.webhook.ts]** HTTP 웹훅 서버 구현 (GitHub/GitLab/Bitbucket Server 지원, HMAC-SHA256 검증)
  - 브랜치명/PR 제목/커밋 메시지에서 Jira 이슈 키 자동 파싱
- **[audit.log.ts]** 날짜별 JSONL 감사 로그 (append-only, 비동기 파일 기록)
- **[permission.guard.ts]** Read/Write/Webhook 토글 방식 권한 가드 (Config-based)
- **[env.ts]** Zod 스키마 확장: `JIRA_AUTH_TYPE`, `JIRA_DEFAULT_ASSIGNEE`, `ALLOW_WRITE_OPERATIONS`, `ALLOW_GIT_WEBHOOK`, `WEBHOOK_SECRET`, `LICENSE_KEY` 추가
- **[mcp.server.ts]** 라우터 패턴으로 전환, 7종 Tool 등록
- **[scripts/pre-install.sh]** 사전 설치 환경 검증 스크립트 (OS, Docker, Node.js, .env, 네트워크, 파일 권한)
- **[Dockerfile]** 멀티 스테이지 빌드 (deps/builder/production), 비루트 사용자 실행
- **[README.md]** 아키텍처 다이어그램, Tool 레퍼런스, 보안 아키텍처, MCP 연동 가이드, Webhook 연동 가이드 전면 재작성

## 3. 미완료 및 다음 진행 작업 (Pending & Next Steps)

- **[Git 브랜치]** `feat/mvp-v2-refactor` 브랜치 생성 후 PR 생성 필요 (main 직접 커밋 금지)
- **[DB 레이어 제거]** v2에서 `better-sqlite3` 의존성 및 `src/db/`, `src/jira/` 구 경로 파일 삭제 작업 필요
  - `src/jira/JiraClient.ts`: → `src/connectors/jira.connector.ts`로 대체됨
  - `src/jira/MetaScanner.ts`: → 폐기 (createMeta 스캐너는 로드맵 v2.1로 이전)
  - `src/db/TemplateDatabase.ts`: → 폐기 (SQLite 제거)
  - `src/mcp/Server.ts`: → `src/core/mcp.server.ts`로 대체됨
- **[라이선스 시스템]** 공개키 인증 기반 라이선스 발급/검증 구현 (별도 웹사이트와 연동)
- **[pnpm install]** `better-sqlite3` 제거 후 `pnpm install` 재실행 필요
- **[실제 Jira 연결 테스트]** `.env` 작성 후 `docker-compose up -d` 실행 및 Tool 동작 검증

## 4. 이슈 및 주의사항 (Issues & Notes)

- `src/jira/` 및 `src/mcp/` 구 디렉토리의 파일들이 **아직 삭제되지 않은 상태**입니다.
  - `src/index.ts`에서 `import { jiraClient } from '../jira/JiraClient'` 등 구 import 참조가 남아 있을 수 있으므로 빌드 전 확인 필요
- `package.json`에서 `better-sqlite3`를 제거했으므로 `pnpm install` 재실행 필수
- `tsconfig.json`의 `"module": "NodeNext"`와 ESM `"type": "module"` 조합 → 파일 임포트 시 `.js` 확장자 명시 필요 (SDK 임포트 방식 유지)
- Webhook 서버는 MCP stdio와 별도 포트(3001)로 구동되므로, Docker Compose에서 포트 매핑 확인 필요

## 5. 산출물 및 참고 자료 (Deliverables & References)

- **신규 파일:**
  - `src/connectors/jira.connector.ts`
  - `src/tools/jira.tools.ts`
  - `src/tools/workflow.tools.ts`
  - `src/core/mcp.server.ts`
  - `src/core/git.webhook.ts`
  - `src/security/audit.log.ts`
  - `src/security/permission.guard.ts`
  - `scripts/pre-install.sh`
  - `.env.example`
- **수정된 파일:**
  - `src/index.ts`, `src/config/env.ts`, `package.json`, `Dockerfile`, `docker-compose.yml`, `README.md`
- **구 파일 (삭제 대상):**
  - `src/jira/JiraClient.ts`, `src/jira/MetaScanner.ts`, `src/db/TemplateDatabase.ts`, `src/mcp/Server.ts`
