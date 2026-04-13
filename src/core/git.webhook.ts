import http from 'http';
import crypto from 'crypto';
import { env } from '../config/env.js';
import { auditLogger } from '../security/audit.log.js';
import { assertPermission } from '../security/permission.guard.js';
import { jiraConnector } from '../connectors/jira.connector.js';

/**
 * Git Webhook 수신기 (Git Integration — onMerge Hook)
 *
 * Git 서버(GitHub, GitLab, Bitbucket Server 등)의 PR/MR Merge 이벤트를
 * HTTP 웹훅으로 수신하여 연결된 Jira 이슈를 자동으로 Done 처리합니다.
 *
 * 브랜치 명명 규칙: feat/PROJ-123-description or fix/PROJ-456
 * → 이슈 키를 브랜치명에서 자동 파싱하여 전환 실행
 *
 * 보안:
 * - WEBHOOK_SECRET 설정 시 HMAC-SHA256 서명 검증
 * - ALLOW_GIT_WEBHOOK=true 설정 시에만 활성화
 */

// Jira 이슈 키 추출 정규식 (예: PROJ-123, SCRUM-456)
const ISSUE_KEY_REGEX = /([A-Z][A-Z0-9]+-\d+)/g;

const DONE_ALIASES = ['done', 'closed', 'resolved', 'complete', '완료', '종료'];

/**
 * 웹훅 페이로드에서 Jira 이슈 키를 추출합니다.
 * 브랜치명, PR 제목, 커밋 메시지에서 탐색합니다.
 */
function extractIssueKeys(payload: any): string[] {
  const sources: string[] = [];

  // GitHub/GitLab/Bitbucket 공통 필드 탐색
  const branchName =
    payload?.pull_request?.head?.ref ||
    payload?.object_attributes?.source_branch ||
    payload?.pullrequest?.source?.branch?.name ||
    '';

  const prTitle =
    payload?.pull_request?.title ||
    payload?.object_attributes?.title ||
    payload?.pullrequest?.title ||
    '';

  const commitMessage =
    payload?.head_commit?.message ||
    payload?.commits?.[0]?.message ||
    '';

  sources.push(branchName, prTitle, commitMessage);

  const allKeys = new Set<string>();
  for (const source of sources) {
    const matches = source.match(ISSUE_KEY_REGEX);
    if (matches) matches.forEach((k) => allKeys.add(k));
  }

  return Array.from(allKeys);
}

/**
 * PR/MR이 실제로 머지된 이벤트인지 확인합니다.
 */
function isMergeEvent(payload: any): boolean {
  // GitHub
  if (payload?.action === 'closed' && payload?.pull_request?.merged === true) return true;
  // GitLab
  if (payload?.object_kind === 'merge_request' && payload?.object_attributes?.state === 'merged') return true;
  // Bitbucket Server
  if (payload?.eventKey === 'pr:merged') return true;
  return false;
}

/**
 * HMAC-SHA256 서명을 검증합니다. (GitHub signature 형식 지원)
 */
function verifySignature(body: string, signature: string): boolean {
  if (!env.WEBHOOK_SECRET) return true; // 시크릿 미설정 시 검증 생략

  const expectedSig = `sha256=${crypto
    .createHmac('sha256', env.WEBHOOK_SECRET)
    .update(body, 'utf-8')
    .digest('hex')}`;

  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig));
  } catch {
    return false;
  }
}

/**
 * Git Webhook HTTP 서버를 시작합니다.
 */
export function startWebhookServer(): http.Server {
  const server = http.createServer(async (req, res) => {
    // POST /webhook 만 처리
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    // 권한 확인
    try {
      assertPermission('webhook');
    } catch (e: any) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
      return;
    }

    // 요청 바디 수집
    let rawBody = '';
    req.on('data', (chunk) => (rawBody += chunk.toString()));
    req.on('end', async () => {
      // 서명 검증
      const signature =
        req.headers['x-hub-signature-256'] ||
        req.headers['x-gitlab-token'] ||
        req.headers['x-signature'] ||
        '';

      if (env.WEBHOOK_SECRET && !verifySignature(rawBody, signature as string)) {
        auditLogger.failure('GIT_WEBHOOK_RECEIVED', 'git-webhook', '서명 검증 실패');
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Signature verification failed' }));
        return;
      }

      let payload: any;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
        return;
      }

      auditLogger.log({
        action: 'GIT_WEBHOOK_RECEIVED',
        actor: 'git-webhook',
        result: 'SUCCESS',
        payload: { isMerge: isMergeEvent(payload) },
      });

      // 머지 이벤트가 아니면 무시
      if (!isMergeEvent(payload)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Not a merge event. Ignored.' }));
        return;
      }

      // 이슈 키 추출
      const issueKeys = extractIssueKeys(payload);
      if (issueKeys.length === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'No Jira issue keys found in payload.' }));
        return;
      }

      // 각 이슈를 Done으로 전환
      const results: Array<{ key: string; status: string; error?: string }> = [];

      for (const issueKey of issueKeys) {
        try {
          // 가용 전환 목록 조회
          const transResp = await jiraConnector.get(`/issue/${issueKey}/transitions`);
          const transitions = transResp.data.transitions as Array<{ id: string; name: string; to: { name: string } }>;

          const transition = transitions.find(
            (t) =>
              DONE_ALIASES.includes(t.name.toLowerCase()) ||
              DONE_ALIASES.includes(t.to.name.toLowerCase())
          );

          if (!transition) {
            results.push({ key: issueKey, status: 'SKIPPED', error: 'Done 전환 없음' });
            continue;
          }

          await jiraConnector.post(`/issue/${issueKey}/transitions`, { transition: { id: transition.id } });

          // 자동 완료 코멘트 추가
          const prTitle = payload?.pull_request?.title || payload?.object_attributes?.title || '알 수 없음';
          const comment = `🎉 Git 머지 자동화: PR "${prTitle}" 머지 완료로 인해 자동 처리되었습니다.`;
          await jiraConnector.post(`/issue/${issueKey}/comment`, { body: comment });

          auditLogger.success('COMPLETE_ISSUE', 'git-webhook', issueKey, { trigger: 'git-merge', prTitle });
          results.push({ key: issueKey, status: 'DONE' });
        } catch (e: any) {
          auditLogger.failure('COMPLETE_ISSUE', 'git-webhook', e.message, issueKey);
          results.push({ key: issueKey, status: 'ERROR', error: e.message });
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ processed: results }));
    });
  });

  server.listen(env.WEBHOOK_PORT, () => {
    process.stderr.write(`🔗 Git Webhook 서버 시작: http://localhost:${env.WEBHOOK_PORT}/webhook\n`);
    process.stderr.write(`   이슈 키 파싱 패턴: 브랜치명/PR 제목/커밋 메시지에서 [A-Z]+-\\d+ 자동 추출\n`);
  });

  return server;
}
