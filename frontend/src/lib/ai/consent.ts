/**
 * 隐私说明版本与同意判定。
 *
 * 版本号变化会要求同一用户重新同意；退出登录不删除同意记录，
 * 但记录按 userId 隔离，切换账号不会复用其他账号的同意状态。
 */
import type { AiConsentRecord } from '@/lib/offline/ai-storage-types';

/** 说明内容或条款变化时递增；与页面展示的说明版本保持一致。 */
/**
 * 隐私说明版本号。
 * 说明内容或条款变化时递增，用户需要重新同意；历史对话不因版本升级删除。
 */
export const AI_CONSENT_VERSION = '2026-12-07';

/** 第八期“允许读取账本数据”的专用说明版本；与第七期通用同意分开判断。 */
export const AI_LEDGER_CONSENT_VERSION = '2026-12-08';

/**
 * 判断本地同意记录是否覆盖当前说明版本。
 * record 为 null 表示从未同意；版本不一致按未同意处理。
 */
export function hasValidConsent(
  record: AiConsentRecord | null,
  version: string = AI_CONSENT_VERSION,
): boolean {
  return record?.version === version;
}

/** 判断第八期账本数据说明是否已同意；版本升级后需要重新同意。 */
export function hasValidLedgerConsent(
  record: AiConsentRecord | null,
  version: string = AI_LEDGER_CONSENT_VERSION,
): boolean {
  return record?.ledgerVersion === version;
}
