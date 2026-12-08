/**
 * 隐私说明版本与同意判定。
 *
 * 版本号变化会要求同一用户重新同意；退出登录不删除同意记录，
 * 但记录按 userId 隔离，切换账号不会复用其他账号的同意状态。
 */
import type { AiConsentRecord } from '@/lib/offline/ai-storage-types';

/** 说明内容或条款变化时递增；与页面展示的说明版本保持一致。 */
export const AI_CONSENT_VERSION = '2026-12-07';

export function hasValidConsent(
  record: AiConsentRecord | null,
  version: string = AI_CONSENT_VERSION,
): boolean {
  return record?.version === version;
}
