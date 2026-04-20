import './config/env.js'; // 환경 변수 검증 최우선 실행
import { JiraMcpServer } from './core/mcp.server.js';
import { startWebhookServer } from './core/git.webhook.js';
import { testJiraConnection } from './connectors/jira.connector.js';
import { env } from './config/env.js';

/**
 * 애플리케이션 진입점
 *
 * 실행 순서:
 * 1. 환경 변수 검증 (env.ts 임포트 시 자동 실행)
 * 2. Jira 연결 테스트
 * 3. MCP 서버 시작 (stdio)
 * 4. Git Webhook 서버 시작 (선택적, HTTP)
 */
async function main() {
  process.stderr.write('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  process.stderr.write('  🔷 On-Prem Jira MCP Server v2.0.0\n');
  process.stderr.write('  📡 Jira 자동화 엔진 (On-Premise / Data Center 전용)\n');
  process.stderr.write('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  // ── Jira 연결 테스트 ──────────────────────────────────────────────────────
  // ⚠️  연결 실패 시에도 MCP 서버를 시작해야 함.
  //     process.exit(1)을 하면 MCP 클라이언트가 initialize 응답을 받지 못하고
  //     "invalid character" JSON 파싱 오류가 발생함.
  const conn = await testJiraConnection();
  if (!conn.success) {
    process.stderr.write(`⚠️  Jira 연결 실패: ${conn.error}\n`);
    process.stderr.write('   .env 파일의 JIRA_HOST, JIRA_USERNAME, JIRA_API_TOKEN을 확인하세요.\n');
    process.stderr.write('   MCP 서버는 시작하지만 모든 Jira 도구 호출이 실패합니다.\n');
  } else {
    process.stderr.write(`✅ Jira 연결 성공 (사용자: ${conn.user})\n`);
    process.stderr.write(`   Host: ${env.JIRA_HOST}\n`);
    process.stderr.write(`   Auth: ${env.JIRA_AUTH_TYPE === 'pat' ? 'PAT (Bearer)' : 'Basic Auth'}\n`);
    process.stderr.write(`   쓰기 허용: ${env.ALLOW_WRITE_OPERATIONS ? '✅ 활성화' : '🔒 비활성화'}\n`);
    process.stderr.write(`   Git Webhook: ${env.ALLOW_GIT_WEBHOOK ? '✅ 활성화' : '🔒 비활성화'}\n`);
  }
  process.stderr.write('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  // ── Git Webhook 서버 (선택적) ─────────────────────────────────────────────
  if (env.ALLOW_GIT_WEBHOOK) {
    startWebhookServer();
  }

  // ── MCP 서버 시작 (stdio) ─────────────────────────────────────────────────
  const mcpServer = new JiraMcpServer();
  await mcpServer.run();
}

main().catch((err) => {
  process.stderr.write(`💥 치명적 오류: ${err.message}\n`);
  process.exit(1);
});
