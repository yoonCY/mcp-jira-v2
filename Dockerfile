FROM node:20-alpine AS base

# better-sqlite3 빌드 의존성이 제거되어 경량화됨
RUN corepack enable && \
    corepack prepare pnpm@latest --activate

WORKDIR /app

# ── 의존성 설치 레이어 (캐시 최적화) ─────────────────────────────────────────
FROM base AS deps
COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile

# ── 빌드 ─────────────────────────────────────────────────────────────────────
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

# ── 프로덕션 이미지 ───────────────────────────────────────────────────────────
FROM node:20-alpine AS production

WORKDIR /app

# 프로덕션 의존성만 복사
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json ./

# 로그/데이터 디렉토리 생성
RUN mkdir -p /app/logs /app/data

# 비루트 사용자 실행 (보안)
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser

EXPOSE 3001

CMD ["node", "dist/index.js"]
