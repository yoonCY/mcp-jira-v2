import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';

// Tools
import { handleSearchIssues, handleCreateIssue, handleTransitionIssue, handleAddComment, handleUpdateComment, handleLinkIssues } from '../tools/jira.tools.js';
import { handleCompleteIssue, handleStartWork, handleCompleteAndStartNext } from '../tools/workflow.tools.js';

// Security
import { auditLogger } from '../security/audit.log.js';

/**
 * MCP 서버 — 라우터 역할
 *
 * 모든 Tool 요청을 수신하여 적절한 핸들러로 라우팅합니다.
 * 보안 검증(권한 가드)은 각 핸들러 내부에서 수행됩니다.
 */
export class JiraMcpServer {
  private server: Server;

  constructor() {
    this.server = new Server(
      { name: 'mcp-jira-v2', version: '2.0.0' },
      { capabilities: { tools: {} } }
    );

    this.registerTools();
    this.registerRouter();

    this.server.onerror = (error) => {
      process.stderr.write(`[MCP Error] ${error}\n`);
    };

    process.on('SIGINT', async () => {
      await this.server.close();
      process.exit(0);
    });
  }

  // ── Tool 스키마 등록 ────────────────────────────────────────────────────────
  private registerTools() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        // ── Core Tools ──────────────────────────────────────────────────────
        {
          name: 'search_issues',
          description: 'JQL로 Jira 이슈를 검색합니다.',
          inputSchema: {
            type: 'object',
            properties: {
              jql: { type: 'string', description: 'JQL 쿼리 문자열 (예: project = PROJ AND status = "To Do")' },
              maxResults: { type: 'number', description: '최대 결과 수 (기본값: 10)', default: 10 },
              fields: { type: 'array', items: { type: 'string' }, description: '반환할 필드 목록' },
            },
            required: ['jql'],
          },
        },
        {
          name: 'create_issue',
          description: 'Jira에 새 이슈를 생성합니다. (⚠️ 쓰기 권한 필요)',
          inputSchema: {
            type: 'object',
            properties: {
              projectKey: { type: 'string', description: '프로젝트 키 (예: SCRUM)' },
              issueType: { type: 'string', description: '이슈 유형 (예: Bug, Task, Story)' },
              summary: { type: 'string', description: '이슈 제목' },
              description: { type: 'string', description: '이슈 설명 (선택사항)' },
              parentKey: { type: 'string', description: '상위 이슈 키 (Sub-task 생성 시 필수)' },
              customFields: { type: 'object', description: '추가 커스텀 필드 (선택사항)', additionalProperties: true },
            },
            required: ['projectKey', 'issueType', 'summary'],
          },
        },
        {
          name: 'transition_issue',
          description: '이슈의 상태를 변경합니다. (⚠️ 쓰기 권한 필요)',
          inputSchema: {
            type: 'object',
            properties: {
              issueKey: { type: 'string', description: '이슈 키 (예: PROJ-123)' },
              targetStatus: { type: 'string', description: '목표 상태 이름 (예: Done, In Progress, To Do)' },
            },
            required: ['issueKey', 'targetStatus'],
          },
        },
        {
          name: 'add_comment',
          description: 'Jira 이슈에 댓글을 추가합니다. (⚠️ 쓰기 권한 필요)',
          inputSchema: {
            type: 'object',
            properties: {
              issueKey: { type: 'string', description: '이슈 키 (예: PROJ-123)' },
              comment: { type: 'string', description: '댓글 내용' },
            },
            required: ['issueKey', 'comment'],
          },
        },
        {
          name: 'update_comment',
          description: 'Jira 이슈의 기존 댓글 내용을 수정합니다. (⚠️ 쓰기 권한 필요)',
          inputSchema: {
            type: 'object',
            properties: {
              issueKey: { type: 'string', description: '이슈 키 (예: PROJ-123)' },
              commentId: { type: 'string', description: '수정할 댓글 ID (add_comment 응답의 Comment ID)' },
              comment: { type: 'string', description: '수정할 새 댓글 내용' },
            },
            required: ['issueKey', 'commentId', 'comment'],
          },
        },
        {
          name: 'link_issues',
          description: '두 개의 이슈를 연결합니다. (예: Relates, Blocks, Cloners)',
          inputSchema: {
            type: 'object',
            properties: {
              type: { type: 'string', description: '연결 유형 (입력 안할 시 env.JIRA_DEFAULT_LINK_TYPE 기본값 사용)' },
              inwardIssue: { type: 'string', description: '원인이 되거나 하위 연결되는 이슈 키 (Inward)' },
              outwardIssue: { type: 'string', description: '결과가 되거나 상위 연결되는 이슈 키 (Outward)' },
            },
            required: ['inwardIssue', 'outwardIssue'],
          },
        },

        // ── Workflow Automation Tools ────────────────────────────────────────
        {
          name: 'complete_issue',
          description: '이슈를 Done으로 완료 처리하고 완료 댓글을 추가합니다. (⚠️ 쓰기 권한 필요)',
          inputSchema: {
            type: 'object',
            properties: {
              issueKey: { type: 'string', description: '완료할 이슈 키 (예: PROJ-123)' },
              comment: { type: 'string', description: '완료 시 추가할 댓글 (선택사항)' },
            },
            required: ['issueKey'],
          },
        },
        {
          name: 'start_work',
          description: '이슈를 In Progress로 전환하고 담당자를 할당합니다. (⚠️ 쓰기 권한 필요)',
          inputSchema: {
            type: 'object',
            properties: {
              issueKey: { type: 'string', description: '시작할 이슈 키 (예: PROJ-123)' },
              assignee: { type: 'string', description: '담당자 계정명 (미입력 시 JIRA_DEFAULT_ASSIGNEE 사용)' },
            },
            required: ['issueKey'],
          },
        },
        {
          name: 'complete_and_start_next',
          description: '현재 이슈를 Done 처리하고 JQL로 다음 할 일을 자동으로 시작합니다. (⚠️ 쓰기 권한 필요)',
          inputSchema: {
            type: 'object',
            properties: {
              issueKey: { type: 'string', description: '완료할 현재 이슈 키 (예: PROJ-123)' },
              nextIssueJql: {
                type: 'string',
                description: '다음 이슈 검색 JQL (미입력 시 기본값: To Do 스프린트 이슈 중 우선순위 최상)',
              },
              assignee: { type: 'string', description: '담당자 계정명 (미입력 시 JIRA_DEFAULT_ASSIGNEE 사용)' },
            },
            required: ['issueKey'],
          },
        },
      ],
    }));
  }

  // ── 요청 라우터 ─────────────────────────────────────────────────────────────
  private registerRouter() {
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      switch (name) {
        // Core
        case 'search_issues':          return handleSearchIssues(args as any);
        case 'create_issue':           return handleCreateIssue(args as any);
        case 'transition_issue':       return handleTransitionIssue(args as any);
        case 'add_comment':            return handleAddComment(args as any);
        case 'update_comment':         return handleUpdateComment(args as any);
        case 'link_issues':            return handleLinkIssues(args as any);

        // Workflow Automation
        case 'complete_issue':         return handleCompleteIssue(args as any);
        case 'start_work':             return handleStartWork(args as any);
        case 'complete_and_start_next':return handleCompleteAndStartNext(args as any);

        default:
          auditLogger.failure('TRANSITION_ISSUE', 'mcp-client', `Unknown tool: ${name}`);
          throw new McpError(ErrorCode.MethodNotFound, `알 수 없는 Tool: ${name}`);
      }
    });
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    process.stderr.write('🚀 Jira MCP Server v2.0.0 시작 (stdio)\n');
    process.stderr.write('   등록된 Tools: search_issues, create_issue, transition_issue, add_comment, update_comment, link_issues,\n');
    process.stderr.write('                 complete_issue, start_work, complete_and_start_next\n');
  }
}
