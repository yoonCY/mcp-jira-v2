import axios, { AxiosInstance, AxiosError } from 'axios';
import { env } from '../config/env.js';

/**
 * Jira REST API Connector (On-Premise / Data Center)
 *
 * - Supports both Basic Auth (username + password) and PAT (token-only)
 * - PAT 인증: JIRA_USERNAME을 비워두고 JIRA_API_TOKEN만 사용 (Bearer 토큰)
 * - Basic 인증: JIRA_USERNAME + JIRA_API_TOKEN (password) 조합
 */
function createJiraConnector(): AxiosInstance {
  const baseURL = env.JIRA_HOST.replace(/\/$/, '') + '/rest/api/2';

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  const instance = axios.create({ baseURL, headers });

  // PAT(Personal Access Token) 우선 적용 vs Basic Auth 폴백
  if (env.JIRA_AUTH_TYPE === 'pat') {
    instance.defaults.headers.common['Authorization'] = `Bearer ${env.JIRA_API_TOKEN}`;
  } else {
    instance.defaults.auth = {
      username: env.JIRA_USERNAME,
      password: env.JIRA_API_TOKEN,
    };
  }

  // 응답 인터셉터 — 명확한 에러 메시지 변환
  instance.interceptors.response.use(
    (res) => res,
    (error: AxiosError) => {
      const status = error.response?.status;
      const data = error.response?.data as any;
      const message = data?.errorMessages?.join(', ') || data?.message || error.message;

      if (status === 401) throw new Error(`[Jira Auth] 인증 실패: 계정/토큰을 확인하세요. (${message})`);
      if (status === 403) throw new Error(`[Jira Auth] 권한 부족: 해당 작업 권한이 없습니다. (${message})`);
      if (status === 404) throw new Error(`[Jira] 리소스를 찾을 수 없습니다. (${message})`);
      throw new Error(`[Jira API] 오류 ${status}: ${message}`);
    }
  );

  return instance;
}

export const jiraConnector = createJiraConnector();

/**
 * Jira 연결 상태를 테스트하고 인증된 사용자 정보를 반환합니다.
 */
export async function testJiraConnection(): Promise<{ success: boolean; user?: string; error?: string }> {
  try {
    const response = await jiraConnector.get('/myself');
    return { success: true, user: response.data.displayName || response.data.name };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

/**
 * 이슈 상태 전환 가능 목록을 조회합니다.
 */
export async function getAvailableTransitions(issueKey: string) {
  const response = await jiraConnector.get(`/issue/${issueKey}/transitions`);
  return response.data.transitions as Array<{ id: string; name: string; to: { name: string } }>;
}

/**
 * 이슈를 특정 이름의 상태로 전환합니다. (이름 기반 자동 매핑)
 * @param issueKey - 이슈 키 (예: PROJ-123)
 * @param targetStatusName - 목표 상태 이름 (예: 'In Progress', 'Done')
 */
export async function transitionToStatus(issueKey: string, targetStatusName: string): Promise<void> {
  const transitions = await getAvailableTransitions(issueKey);

  // 대소문자 구분 없이 매칭 (현지화된 상태명 포함)
  const matchingTerms = [targetStatusName.toLowerCase()];
  const DONE_ALIASES = ['done', 'closed', 'resolved', 'complete', '완료', '종료'];
  const IN_PROGRESS_ALIASES = ['in progress', 'in-progress', '진행 중', '진행중', 'start'];

  if (DONE_ALIASES.some((a) => matchingTerms.includes(a))) {
    matchingTerms.push(...DONE_ALIASES);
  } else if (IN_PROGRESS_ALIASES.some((a) => matchingTerms.includes(a))) {
    matchingTerms.push(...IN_PROGRESS_ALIASES);
  }

  const transition = transitions.find((t) => matchingTerms.includes(t.name.toLowerCase()) || matchingTerms.includes(t.to.name.toLowerCase()));

  if (!transition) {
    const available = transitions.map((t) => `"${t.name}" → "${t.to.name}"`).join(', ');
    throw new Error(`상태 전환 실패: "${targetStatusName}"로 전환 불가. 가능한 전환: [${available}]`);
  }

  await jiraConnector.post(`/issue/${issueKey}/transitions`, {
    transition: { id: transition.id },
  });
}
