# mcp-jira-v2 Operational Rules

## 1. Environment & Path
- 모든 작업은 `D:/projects/mcp-jira-v2`를 기준으로 합니다.
- 호스트(Windows)에 직접 Node 설치를 지양하며, Docker 컨테이너 기반으로 실행(Dev Containers 권장)합니다.
- 패키지 매니저는 반드시 `pnpm`을 사용합니다. (Docker 안에서 또는 익명 볼륨 활용으로 성능 보장)

## 2. Infrastructure & Storage
- 대용량 데이터, 백업 또는 아카이브될 자료는 `K:/` NAS 경로를 고려합니다.
- 본 프로젝트는 `better-sqlite3`를 사용하므로, SQLite DB 파일이 위치할 `./data` 디렉토리 등은 호스트 볼륨에 직접 마운트시 WAL 모드 등으로 인한 Lock 이슈가 발생할 수 있습니다. 성능과 I/O 최적화를 위해 컨테이너 내부 익명 볼륨을 고려하거나 성능 이슈 발생 시 주의합니다.

## 3. Architecture & Security (Zero-Trust)
- Jira 통신에 사용되는 Token 등은 `.env`에서 관리되며, LLM에게 직접 노출되지 않도록 철저히 검증(Guardrail)합니다.
- 모든 MCP Tool의 Payload(요청 파라미터)는 Zod와 같은 스키마 검증 도구 등을 통해 Sanitize 처리 후 백엔드로 넘겨집니다.
- v22 아키텍처에 따라 빠르고 안전한 상태 유지를 구성합니다.

## 4. Git Rules
- `main` 직접 푸시 금지. `feat/`, `fix/` 브랜치 활용.
- PR 생성 및 Conventional Commits 준수.

## 5. Session State
- 대규모 수정 및 마일스톤 완료 전/후에는 `.ai/state/sessions/` 에 현재 상황 로그를 기록하여 컨텍스트 단절을 막습니다.
