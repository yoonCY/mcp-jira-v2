import { jiraConnector } from '../connectors/jira.connector.js';
import { auditLogger } from '../security/audit.log.js';
import { assertPermission } from '../security/permission.guard.js';
import { env } from '../config/env.js';

const ACTOR = 'mcp-client';

/**
 * Jira 핵심 도구 핸들러 (Core Tools)
 *
 * 낮은 수준의 Jira 작업을 처리합니다.
 * 모든 쓰기 작업은 권한 검증과 감사 로그를 거칩니다.
 */

// ─────────────────────────────────────────────────────────────────────────────
// search_issues
// ─────────────────────────────────────────────────────────────────────────────
export async function handleSearchIssues(args: { jql: string; maxResults?: number; fields?: string[] }) {
  const { jql, maxResults = 10, fields = ['summary', 'status', 'assignee', 'priority', 'created', 'updated'] } = args;

  try {
    const resp = await jiraConnector.post('/search', { jql, maxResults, fields });
    const issues = resp.data.issues.map((issue: any) => ({
      key: issue.key,
      summary: issue.fields.summary,
      status: issue.fields.status?.name,
      assignee: issue.fields.assignee?.displayName ?? null,
      priority: issue.fields.priority?.name ?? null,
      updated: issue.fields.updated,
    }));

    return {
      content: [
        {
          type: 'text',
          text: issues.length === 0
            ? `JQL 결과 없음: "${jql}"`
            : `총 ${issues.length}건 조회됨:\n${JSON.stringify(issues, null, 2)}`,
        },
      ],
    };
  } catch (e: any) {
    return { content: [{ type: 'text', text: `검색 오류: ${e.message}` }], isError: true };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// create_issue
// ─────────────────────────────────────────────────────────────────────────────
export async function handleCreateIssue(args: {
  projectKey: string;
  issueType: string;
  summary: string;
  description?: string;
  parentKey?: string;
  customFields?: Record<string, unknown>;
}) {
  assertPermission('write');

  const { projectKey, issueType, summary, description, parentKey, customFields = {} } = args;

  if (!summary?.trim()) {
    return { content: [{ type: 'text', text: 'Summary(제목)는 비워둘 수 없습니다.' }], isError: true };
  }

  try {
    const payload = {
      fields: {
        project: { key: projectKey },
        issuetype: { name: issueType },
        summary,
        ...(description ? { description } : {}),
        ...(parentKey ? { parent: { key: parentKey } } : {}),
        ...customFields,
      },
    };

    const resp = await jiraConnector.post('/issue', payload);
    const key = resp.data.key;

    auditLogger.success('CREATE_ISSUE', ACTOR, key, { projectKey, issueType, summary });

    return {
      content: [{ type: 'text', text: `✅ 이슈 생성 완료: ${key}\nURL: ${env_buildUrl(key)}` }],
    };
  } catch (e: any) {
    auditLogger.failure('CREATE_ISSUE', ACTOR, e.message);
    return { content: [{ type: 'text', text: `생성 오류: ${e.message}` }], isError: true };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// transition_issue
// ─────────────────────────────────────────────────────────────────────────────
export async function handleTransitionIssue(args: { issueKey: string; targetStatus: string }) {
  assertPermission('write');
  const { issueKey, targetStatus } = args;

  try {
    // 가용 전환 목록 조회
    const resp = await jiraConnector.get(`/issue/${issueKey}/transitions`);
    const transitions = resp.data.transitions as Array<{ id: string; name: string; to: { name: string } }>;

    const DONE_ALIASES = ['done', 'closed', 'resolved', 'complete', '완료', '종료'];
    const IN_PROGRESS_ALIASES = ['in progress', 'in-progress', '진행 중', '진행중', 'in_progress'];

    const target = targetStatus.toLowerCase();
    const matchPool = DONE_ALIASES.includes(target)
      ? DONE_ALIASES
      : IN_PROGRESS_ALIASES.includes(target)
      ? IN_PROGRESS_ALIASES
      : [target];

    const transition = transitions.find(
      (t) => matchPool.includes(t.name.toLowerCase()) || matchPool.includes(t.to.name.toLowerCase())
    );

    if (!transition) {
      const available = transitions.map((t) => `"${t.to.name}"`).join(', ');
      return {
        content: [{ type: 'text', text: `전환 실패: "${targetStatus}" 상태 없음. 가능: [${available}]` }],
        isError: true,
      };
    }

    await jiraConnector.post(`/issue/${issueKey}/transitions`, { transition: { id: transition.id } });
    auditLogger.success('TRANSITION_ISSUE', ACTOR, issueKey, { targetStatus });

    return {
      content: [{ type: 'text', text: `✅ ${issueKey} → "${transition.to.name}" 전환 완료` }],
    };
  } catch (e: any) {
    auditLogger.failure('TRANSITION_ISSUE', ACTOR, e.message, issueKey);
    return { content: [{ type: 'text', text: `전환 오류: ${e.message}` }], isError: true };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// add_comment
// ─────────────────────────────────────────────────────────────────────────────
export async function handleAddComment(args: { issueKey: string; comment: string }) {
  assertPermission('write');
  const { issueKey, comment } = args;

  try {
    const resp = await jiraConnector.post(`/issue/${issueKey}/comment`, { body: comment });
    auditLogger.success('ADD_COMMENT', ACTOR, issueKey);

    return {
      content: [{ type: 'text', text: `✅ ${issueKey}에 댓글 추가 완료. Comment ID: ${resp.data.id}` }],
    };
  } catch (e: any) {
    auditLogger.failure('ADD_COMMENT', ACTOR, e.message, issueKey);
    return { content: [{ type: 'text', text: `댓글 오류: ${e.message}` }], isError: true };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// update_comment
// ─────────────────────────────────────────────────────────────────────────────
export async function handleUpdateComment(args: { issueKey: string; commentId: string; comment: string }) {
  assertPermission('write');
  const { issueKey, commentId, comment } = args;

  if (!commentId?.trim()) {
    return { content: [{ type: 'text', text: 'commentId는 비워둘 수 없습니다.' }], isError: true };
  }

  try {
    await jiraConnector.put(`/issue/${issueKey}/comment/${commentId}`, { body: comment });
    auditLogger.success('UPDATE_COMMENT', ACTOR, issueKey, { commentId });

    return {
      content: [{ type: 'text', text: `✅ ${issueKey} 댓글(ID: ${commentId}) 수정 완료` }],
    };
  } catch (e: any) {
    auditLogger.failure('UPDATE_COMMENT', ACTOR, e.message, issueKey);
    return { content: [{ type: 'text', text: `댓글 수정 오류: ${e.message}` }], isError: true };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// link_issues
// ─────────────────────────────────────────────────────────────────────────────
export async function handleLinkIssues(args: { type?: string; inwardIssue: string; outwardIssue: string }) {
  assertPermission('write');
  const { type, inwardIssue, outwardIssue } = args;
  const linkType = type || env.JIRA_DEFAULT_LINK_TYPE;

  try {
    const payload = {
      type: { name: linkType },
      inwardIssue: { key: inwardIssue },
      outwardIssue: { key: outwardIssue },
    };

    await jiraConnector.post('/issueLink', payload);
    auditLogger.success('LINK_ISSUES', ACTOR, `${inwardIssue} -> ${outwardIssue}`, { linkType });

    return {
      content: [{ type: 'text', text: `✅ 이슈 연결 완료: ${inwardIssue} [${linkType}] ${outwardIssue}` }],
    };
  } catch (e: any) {
    auditLogger.failure('LINK_ISSUES', ACTOR, e.message, `${inwardIssue} -> ${outwardIssue}`);
    return { content: [{ type: 'text', text: `연결 오류: ${e.message}` }], isError: true };
  }
}

// 내부 유틸: Jira 이슈 URL 생성
function env_buildUrl(issueKey: string): string {
  return `${env.JIRA_HOST.replace(/\/$/, '')}/browse/${issueKey}`;
}
