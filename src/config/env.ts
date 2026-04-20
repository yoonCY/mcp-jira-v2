import { config } from 'dotenv';
import { z } from 'zod';

config();

/**
 * 환경 변수 스키마 (Zod 기반 런타임 검증)
 *
 * 이 파일은 애플리케이션이 시작될 때 단 한 번 실행됩니다.
 * 필수 환경 변수가 누락되거나 유효하지 않으면 즉시 종료합니다.
 */
const envSchema = z.object({
  // Jira 연결 설정
  JIRA_HOST: z.string().url('JIRA_HOST는 유효한 URL이어야 합니다 (예: https://jira.company.com)'),
  JIRA_USERNAME: z.string().default(''), // PAT 모드에서는 빈 문자열 허용
  JIRA_API_TOKEN: z.string().min(1, 'JIRA_API_TOKEN은 필수입니다'),
  JIRA_AUTH_TYPE: z.enum(['basic', 'pat']).default('basic'),

  // 자동화 설정 — 작업 할당 시 사용할 기본 계정
  JIRA_DEFAULT_ASSIGNEE: z.string().default(''),

  // 이슈 연결 시 기본 연결 유형 (예: "Relates", "1.관련이슈" 등)
  JIRA_DEFAULT_LINK_TYPE: z.string().default('Relates'),

  // 보안 — 쓰기/웹훅 활성화 토글
  ALLOW_WRITE_OPERATIONS: z
    .string()
    .transform((v) => v.toLowerCase() === 'true')
    .default('false'),
  ALLOW_GIT_WEBHOOK: z
    .string()
    .transform((v) => v.toLowerCase() === 'true')
    .default('false'),

  // Git Webhook 보안 시크릿 (HMAC 검증)
  WEBHOOK_SECRET: z.string().optional(),

  // 웹훅 서버 포트 (HTTP 수신용)
  WEBHOOK_PORT: z.string().transform(Number).default('3001'),

  // 라이선스 (공개키 인증)
  LICENSE_KEY: z.string().optional(),

  // 런타임 환경
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

const _env = envSchema.safeParse(process.env);

if (!_env.success) {
  process.stderr.write('❌ 환경 변수 검증 실패:\n');
  process.stderr.write(JSON.stringify(_env.error.format(), null, 2) + '\n');
  process.stderr.write('\n💡 .env 파일을 참고하여 필수 환경 변수를 설정하세요.\n');
  process.exit(1);
}

export const env = _env.data;
export type Env = z.infer<typeof envSchema>;
