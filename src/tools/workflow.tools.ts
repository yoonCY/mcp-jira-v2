import { jiraConnector } from '../connectors/jira.connector.js';
import { auditLogger } from '../security/audit.log.js';
import { assertPermission } from '../security/permission.guard.js';
import { env } from '../config/env.js';

/**
 * 워크플로우 자동화 도구 (Workflow Automation Tools)
 *
 * 이 파일이 이 프로젝트의 핵심 가치입니다.
 * 개발자의 반복적인 수동 작업을 제거하는 고수준 자동화 도구를 제공합니다.
 *
 * Tools:
 *  - complete_issue: 이슈를 Done으로 완료 처리
 *  - start_work: 이슈를 In Progress로 전환 + 본인에게 할당
 *  - complete_and_start_next: 현재 완료 후 다음 할 일 자동 시작
 */

const ACTOR = 'mcp-client';

// ─────────────────────────────────────────────────────────────────────────────
// 내부 유틸: 상태명 매칭 기반 전환
// ─────────────────────────────────────────────────────────────────────────────
const DONE_ALIASES = ['done', 'closed', 'resolved', 'complete', 'completed', '완료', '종료'];
const IN_PROGRESS_ALIASES = ['in progress', 'in-progress', 'in_progress', '진행 중', '진행중', 'start', 'started'];

async function performTransition(issueKey: string, targetAliases: string[]): Promise<string> {
  const resp = await jiraConnector.get(`/issue/${issueKey}/transitions`);
  const transitions = resp.data.transitions as Array<{ id: string; name: string; to: { name: string } }>;

  const transition = transitions.find(
    (t) =>
      targetAliases.includes(t.name.toLowerCase()) ||
      targetAliases.includes(t.to.name.toLowerCase())
  );

  if (!transition) {
    const available = transitions.map((t) => `"${t.to.name}"`).join(', ');
    throw new Error(`전환 불가: 가능한 상태 [${available}]`);
  }

  await jiraConnector.post(`/issue/${issueKey}/transitions`, { transition: { id: transition.id } });
  return transition.to.name;
}

async function performAssign(issueKey: string, username: string): Promise<void> {
  // Jira Data Center: name 필드 / Cloud: accountId 필드
  try {
    await jiraConnector.put(`/issue/${issueKey}/assignee`, { name: username });
  } catch {
    // Cloud fallback
    await jiraConnector.put(`/issue/${issueKey}/assignee`, { accountId: username });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// complete_issue(issueKey)
// 이슈를 Done 상태로 전환하고 완료 코멘트를 추가합니다.
// ─────────────────────────────────────────────────────────────────────────────
export async function handleCompleteIssue(args: {
  issueKey: string;
  comment?: string;
}) {
  assertPermission('write');
  const { issueKey, comment } = args;

  try {
    // 1. Done 상태로 전환
    const toStatus = await performTransition(issueKey, DONE_ALIASES);

    // 2. 완료 코멘트 추가 (선택적)
    const finalComment = comment ?? '✅ 자동화 시스템에 의해 작업이 완료 처리되었습니다.';
    await jiraConnector.post(`/issue/${issueKey}/comment`, { body: finalComment });

    auditLogger.success('COMPLETE_ISSUE', ACTOR, issueKey, { toStatus });

    return {
      content: [
        {
          type: 'text',
          text: `✅ [COMPLETE] ${issueKey} → "${toStatus}" 전환 완료\n💬 댓글: "${finalComment}"`,
        },
      ],
    };
  } catch (e: any) {
    auditLogger.failure('COMPLETE_ISSUE', ACTOR, e.message, issueKey);
    return { content: [{ type: 'text', text: `완료 처리 오류: ${e.message}` }], isError: true };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// start_work(issueKey)
// 이슈를 In Progress로 전환하고 현재 사용자에게 할당합니다.
// ─────────────────────────────────────────────────────────────────────────────
export async function handleStartWork(args: {
  issueKey: string;
  assignee?: string;
}) {
  assertPermission('write');
  const { issueKey } = args;
  const assignee = args.assignee || env.JIRA_DEFAULT_ASSIGNEE;

  try {
    // 1. In Progress 상태로 전환
    const toStatus = await performTransition(issueKey, IN_PROGRESS_ALIASES);

    // 2. 담당자 할당
    if (assignee) {
      await performAssign(issueKey, assignee);
    }

    // 3. 시작 코멘트
    const startComment = `🚀 작업 시작 (담당자: ${assignee || '미지정'})`;
    await jiraConnector.post(`/issue/${issueKey}/comment`, { body: startComment });

    auditLogger.success('START_WORK', ACTOR, issueKey, { toStatus, assignee });

    return {
      content: [
        {
          type: 'text',
          text: `🚀 [START_WORK] ${issueKey} → "${toStatus}" 전환\n👤 담당자: ${assignee || '미지정'}`,
        },
      ],
    };
  } catch (e: any) {
    auditLogger.failure('START_WORK', ACTOR, e.message, issueKey);
    return { content: [{ type: 'text', text: `작업 시작 오류: ${e.message}` }], isError: true };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// complete_and_start_next(issueKey)
// 현재 이슈를 완료 처리하고 JQL로 다음 할 일을 자동 시작합니다.
// ─────────────────────────────────────────────────────────────────────────────
export async function handleCompleteAndStartNext(args: {
  issueKey: string;
  nextIssueJql?: string;
  assignee?: string;
}) {
  assertPermission('write');
  const { issueKey } = args;
  const assignee = args.assignee || env.JIRA_DEFAULT_ASSIGNEE;

  // 다음 이슈 검색 JQL: 할당된 미완료 이슈 중 우선순위 높은 것
  const nextIssueJql =
    args.nextIssueJql ??
    `assignee = "${assignee}" AND status = "To Do" AND sprint in openSprints() ORDER BY priority ASC, created ASC`;

  try {
    // ── Step 1: 현재 이슈 완료
    const toStatus = await performTransition(issueKey, DONE_ALIASES);
    const doneComment = `✅ ${issueKey} 완료 처리 (자동화)`;
    await jiraConnector.post(`/issue/${issueKey}/comment`, { body: doneComment });

    auditLogger.success('COMPLETE_ISSUE', ACTOR, issueKey, { toStatus, trigger: 'complete_and_start_next' });

    // ── Step 2: 다음 이슈 검색
    let nextMessage = '➡️ 다음 이슈를 찾을 수 없습니다. 백로그를 확인하세요.';
    let nextIssueKey: string | null = null;

    try {
      const searchResp = await jiraConnector.post('/search', {
        jql: nextIssueJql,
        maxResults: 1,
        fields: ['summary', 'status', 'priority'],
      });

      const issues = searchResp.data.issues;
      if (issues && issues.length > 0) {
        const next = issues[0];
        nextIssueKey = next.key;

        // ── Step 3: 다음 이슈 시작
        const nextStatus = await performTransition(nextIssueKey!, IN_PROGRESS_ALIASES);
        if (assignee) {
          await performAssign(nextIssueKey!, assignee);
        }

        const nextComment = `🚀 ${issueKey} 완료 후 자동으로 작업 시작 (담당자: ${assignee || '미지정'})`;
        await jiraConnector.post(`/issue/${nextIssueKey}/comment`, { body: nextComment });

        auditLogger.success('START_WORK', ACTOR, nextIssueKey!, {
          trigger: 'complete_and_start_next',
          fromIssue: issueKey,
        });

        nextMessage = `🚀 [NEXT] ${nextIssueKey} (${next.fields.summary}) → "${nextStatus}" 자동 시작\n👤 담당자: ${assignee || '미지정'}`;
      }
    } catch (nextError: any) {
      nextMessage = `⚠️ 다음 이슈 검색/시작 실패: ${nextError.message}`;
    }

    auditLogger.success('COMPLETE_AND_START_NEXT', ACTOR, issueKey, { nextIssueKey });

    return {
      content: [
        {
          type: 'text',
          text: `✅ [STEP 1] ${issueKey} → "${toStatus}" 완료\n\n${nextMessage}`,
        },
      ],
    };
  } catch (e: any) {
    auditLogger.failure('COMPLETE_AND_START_NEXT', ACTOR, e.message, issueKey);
    return { content: [{ type: 'text', text: `자동화 오류: ${e.message}` }], isError: true };
  }
}
