import { env } from '../config/env.js';

/**
 * 권한 가드 (PermissionGuard)
 *
 * 쓰기 작업을 수행하기 전에 환경 설정을 기반으로 권한을 검증합니다.
 * MVP 수준의 Config-based 토글을 제공하며, 추후 RBAC으로 확장 가능합니다.
 */

export type OperationType = 'read' | 'write' | 'webhook';

export interface PermissionResult {
  allowed: boolean;
  reason?: string;
}

/**
 * 작업 유형에 따른 권한을 확인합니다.
 *
 * @param operation - 'read' | 'write' | 'webhook'
 * @returns PermissionResult
 */
export function checkPermission(operation: OperationType): PermissionResult {
  switch (operation) {
    case 'read':
      // 읽기는 항상 허용 (기본 정책: Read-Only 우선)
      return { allowed: true };

    case 'write':
      // 쓰기 작업 허용 여부: 환경변수로 제어
      if (!env.ALLOW_WRITE_OPERATIONS) {
        return {
          allowed: false,
          reason: '쓰기 작업이 비활성화되어 있습니다. ALLOW_WRITE_OPERATIONS=true 로 설정하세요.',
        };
      }
      return { allowed: true };

    case 'webhook':
      // Git 웹훅 허용 여부
      if (!env.ALLOW_GIT_WEBHOOK) {
        return {
          allowed: false,
          reason: 'Git Webhook이 비활성화되어 있습니다. ALLOW_GIT_WEBHOOK=true 로 설정하세요.',
        };
      }
      return { allowed: true };

    default:
      return { allowed: false, reason: '알 수 없는 작업 유형입니다.' };
  }
}

/**
 * 권한 검증 래퍼 — 권한 거부 시 예외를 던집니다.
 * 모든 쓰기 핸들러의 진입부에서 호출합니다.
 */
export function assertPermission(operation: OperationType): void {
  const result = checkPermission(operation);
  if (!result.allowed) {
    throw new Error(`[PermissionDenied] ${result.reason}`);
  }
}
