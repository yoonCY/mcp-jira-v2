#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# On-Prem Jira MCP Server v2 — Pre-Installation Check Script
# pre-install.sh
#
# 설치 전 실행하여 호환성과 환경을 검증합니다.
# 사용법: bash pre-install.sh
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

PASS=0
WARN=0
FAIL=0

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  🔷 On-Prem Jira MCP Server v2 — 사전 설치 검증"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# ── 함수 정의 ─────────────────────────────────────────────────────────────────
check_pass() { echo -e "${GREEN}  ✅ PASS${NC} $1"; ((PASS++)); }
check_warn() { echo -e "${YELLOW}  ⚠️  WARN${NC} $1"; ((WARN++)); }
check_fail() { echo -e "${RED}  ❌ FAIL${NC} $1"; ((FAIL++)); }

# ── 1. OS 확인 ────────────────────────────────────────────────────────────────
echo -e "${BLUE}[1/6] OS 및 아키텍처 확인${NC}"
OS=$(uname -s 2>/dev/null || echo "Unknown")
ARCH=$(uname -m 2>/dev/null || echo "Unknown")
echo "      OS: $OS | Arch: $ARCH"

if [[ "$OS" == "Linux" || "$OS" == "Darwin" ]]; then
  check_pass "지원되는 OS ($OS)"
elif echo "$OS" | grep -qi "MINGW\|MSYS\|CYGWIN"; then
  check_warn "Windows 환경 감지 (Git Bash/WSL). Docker 사용을 강력 권장합니다."
else
  check_warn "OS를 자동 감지하지 못했습니다. ($OS) Docker 사용을 권장합니다."
fi
echo ""

# ── 2. Docker 확인 ────────────────────────────────────────────────────────────
echo -e "${BLUE}[2/6] Docker 런타임 확인${NC}"
if command -v docker &>/dev/null; then
  DOCKER_VER=$(docker --version 2>/dev/null || echo "버전 확인 불가")
  check_pass "Docker 설치됨: $DOCKER_VER"

  if docker info &>/dev/null 2>&1; then
    check_pass "Docker 데몬 실행 중"
  else
    check_fail "Docker 데몬이 실행되지 않습니다. Docker Desktop을 시작하세요."
  fi

  if command -v docker-compose &>/dev/null || docker compose version &>/dev/null 2>&1; then
    check_pass "Docker Compose 사용 가능"
  else
    check_warn "Docker Compose를 찾을 수 없습니다. 수동 실행이 필요합니다."
  fi
else
  check_warn "Docker가 설치되지 않았습니다. Node.js 직접 실행이 필요합니다."
fi
echo ""

# ── 3. Node.js / pnpm 확인 (Docker 미사용 시) ────────────────────────────────
echo -e "${BLUE}[3/6] Node.js / pnpm 확인 (Docker 미사용 환경)${NC}"
if command -v node &>/dev/null; then
  NODE_VER=$(node --version)
  NODE_MAJOR=$(echo "$NODE_VER" | sed 's/v\([0-9]*\).*/\1/')
  if [[ "$NODE_MAJOR" -ge 18 ]]; then
    check_pass "Node.js $NODE_VER (요구사항: v18+)"
  else
    check_fail "Node.js $NODE_VER 는 지원하지 않습니다. v18 이상으로 업그레이드하세요."
  fi
else
  check_warn "Node.js 미설치 (Docker 사용 시 불필요)"
fi

if command -v pnpm &>/dev/null; then
  PNPM_VER=$(pnpm --version)
  check_pass "pnpm $PNPM_VER"
else
  check_warn "pnpm 미설치 (npm/npx로 설치: npm install -g pnpm)"
fi
echo ""

# ── 4. .env 파일 확인 ─────────────────────────────────────────────────────────
echo -e "${BLUE}[4/6] 환경 설정 파일 확인${NC}"
if [[ -f ".env" ]]; then
  check_pass ".env 파일 존재"

  # 필수 변수 확인
  if grep -q "^JIRA_HOST=" .env && ! grep -q "JIRA_HOST=https://jira.yourcompany.com" .env; then
    check_pass "JIRA_HOST 설정됨"
  else
    check_fail "JIRA_HOST가 기본값이거나 없습니다. 실제 Jira 주소로 변경하세요."
  fi

  if grep -q "^JIRA_API_TOKEN=" .env && ! grep -q "JIRA_API_TOKEN=your_" .env; then
    check_pass "JIRA_API_TOKEN 설정됨"
  else
    check_fail "JIRA_API_TOKEN이 설정되지 않았습니다. Jira에서 PAT 또는 API 토큰을 발급하세요."
  fi
else
  check_fail ".env 파일이 없습니다. '.env.example'을 복사하여 .env를 생성하세요:"
  echo "         cp .env.example .env"
fi
echo ""

# ── 5. 네트워크 — Jira 연결 확인 ──────────────────────────────────────────────
echo -e "${BLUE}[5/6] Jira 서버 네트워크 도달 가능성 확인${NC}"
if [[ -f ".env" ]]; then
  JIRA_HOST=$(grep "^JIRA_HOST=" .env | cut -d'=' -f2 | tr -d '"' | tr -d "'")
  if [[ -n "$JIRA_HOST" && "$JIRA_HOST" != "https://jira.yourcompany.com" ]]; then
    JIRA_DOMAIN=$(echo "$JIRA_HOST" | sed 's|https\?://||' | cut -d'/' -f1)
    if ping -c 1 -W 2 "$JIRA_DOMAIN" &>/dev/null 2>&1 || curl -s --connect-timeout 3 "$JIRA_HOST" -o /dev/null &>/dev/null; then
      check_pass "Jira 서버 도달 가능: $JIRA_HOST"
    else
      check_warn "Jira 서버에 연결할 수 없습니다: $JIRA_HOST (VPN 연결 또는 방화벽 확인 필요)"
    fi
  else
    check_warn "JIRA_HOST가 기본값입니다. 네트워크 확인을 건너뜁니다."
  fi
else
  check_warn ".env 없음 — 네트워크 확인 건너뜀"
fi
echo ""

# ── 6. 디렉토리 쓰기 권한 ─────────────────────────────────────────────────────
echo -e "${BLUE}[6/6] 파일 시스템 권한 확인${NC}"
if touch ./logs/.test_write 2>/dev/null; then
  rm -f ./logs/.test_write
  check_pass "logs/ 디렉토리 쓰기 권한 있음"
elif mkdir -p ./logs 2>/dev/null && touch ./logs/.test_write 2>/dev/null; then
  rm -f ./logs/.test_write
  check_pass "logs/ 디렉토리 생성 및 쓰기 권한 확인됨"
else
  check_warn "logs/ 디렉토리 접근 제한됨 (서버 시작 시 자동 생성 시도)"
fi

if touch ./data/.test_write 2>/dev/null; then
  rm -f ./data/.test_write
  check_pass "data/ 디렉토리 쓰기 권한 있음"
elif mkdir -p ./data 2>/dev/null && touch ./data/.test_write 2>/dev/null; then
  rm -f ./data/.test_write
  check_pass "data/ 디렉토리 생성 및 쓰기 권한 확인됨"
else
  check_warn "data/ 디렉토리 접근 제한됨 (SQLite DB 저장소)"
fi
echo ""

# ── 결과 요약 ─────────────────────────────────────────────────────────────────
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo -e "  결과 요약: ${GREEN}PASS: $PASS${NC}  ${YELLOW}WARN: $WARN${NC}  ${RED}FAIL: $FAIL${NC}"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

if [[ "$FAIL" -gt 0 ]]; then
  echo -e "${RED}❌ $FAIL개의 필수 항목이 실패했습니다. 위 항목을 해결한 후 다시 실행하세요.${NC}"
  exit 1
elif [[ "$WARN" -gt 0 ]]; then
  echo -e "${YELLOW}⚠️  $WARN개의 경고가 있습니다. 확인 후 설치를 진행하세요.${NC}"
  echo ""
  echo "  다음 단계:"
  echo "  1. docker-compose up -d   (Docker 환경)"
  echo "  2. 또는: pnpm install && pnpm dev   (로컬 환경)"
  exit 0
else
  echo -e "${GREEN}✅ 모든 검증 통과! 설치를 진행하세요.${NC}"
  echo ""
  echo "  다음 단계:"
  echo "  1. docker-compose up -d"
  exit 0
fi
