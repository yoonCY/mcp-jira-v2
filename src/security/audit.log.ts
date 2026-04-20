import fs from 'fs';
import path from 'path';

/**
 * Audit Action — 모든 쓰기 작업의 유형을 정의합니다.
 */
export type AuditAction =
  | 'CREATE_ISSUE'
  | 'TRANSITION_ISSUE'
  | 'ADD_COMMENT'
  | 'UPDATE_COMMENT'
  | 'ASSIGN_ISSUE'
  | 'GIT_WEBHOOK_RECEIVED'
  | 'COMPLETE_ISSUE'
  | 'START_WORK'
  | 'COMPLETE_AND_START_NEXT'
  | 'LINK_ISSUES';

export interface AuditEntry {
  timestamp: string;
  action: AuditAction;
  issueKey?: string;
  actor: string; // MCP client or 'git-webhook'
  payload?: Record<string, unknown>;
  result: 'SUCCESS' | 'FAILURE';
  error?: string;
}

/**
 * 감사 로그 관리자 (AuditLogger)
 *
 * 모든 Jira 쓰기 작업을 파일 기반으로 기록합니다.
 * 보안 감사를 위한 불변(append-only) 로그입니다.
 */
class AuditLogger {
  private logFile: string;

  constructor() {
    const logsDir = path.resolve(process.cwd(), 'logs');
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true });
    }
    // 날짜별 로그 파일 분리
    const today = new Date().toISOString().split('T')[0];
    this.logFile = path.join(logsDir, `audit-${today}.jsonl`);
  }

  /**
   * 감사 항목을 JSONL(JSON Lines) 형식으로 기록합니다.
   */
  log(entry: Omit<AuditEntry, 'timestamp'>): void {
    const fullEntry: AuditEntry = {
      timestamp: new Date().toISOString(),
      ...entry,
    };

    // 콘솔 출력 (stderr → MCP 프로토콜 충돌 방지)
    const icon = entry.result === 'SUCCESS' ? '✅' : '❌';
    process.stderr.write(
      `${icon} [AUDIT] ${fullEntry.timestamp} | ${entry.action} | Issue: ${entry.issueKey ?? 'N/A'} | Actor: ${entry.actor} | ${entry.result}${entry.error ? ` | Error: ${entry.error}` : ''}\n`
    );

    // 파일 추가 기록 (비동기 - 성능 우선)
    const line = JSON.stringify(fullEntry) + '\n';
    fs.appendFile(this.logFile, line, (err) => {
      if (err) {
        process.stderr.write(`[AUDIT ERROR] 로그 파일 기록 실패: ${err.message}\n`);
      }
    });
  }

  /**
   * 성공 로그 단축 메서드
   */
  success(action: AuditAction, actor: string, issueKey?: string, payload?: Record<string, unknown>): void {
    this.log({ action, actor, issueKey, payload, result: 'SUCCESS' });
  }

  /**
   * 실패 로그 단축 메서드
   */
  failure(action: AuditAction, actor: string, error: string, issueKey?: string): void {
    this.log({ action, actor, issueKey, result: 'FAILURE', error });
  }
}

// 애플리케이션 전역 싱글톤 인스턴스
export const auditLogger = new AuditLogger();
