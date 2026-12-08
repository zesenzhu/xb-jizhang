import type { AiCitation } from '@/lib/api/ai-types';
import { buildBillDrilldownUrl, type BillDrilldownInput } from '@/lib/bill/bill-drilldown';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 把服务端引用映射为账本页下钻参数；null 字段直接省略。 */
export function citationToDrilldownInput(citation: AiCitation): BillDrilldownInput {
  const filters = citation.filters;
  return {
    startAt: filters.startAt,
    endAt: filters.endAt,
    type: filters.type,
    categoryRootId: filters.categoryRootId,
    categoryId: filters.categoryId,
    uncategorized: filters.uncategorized,
    accountId: filters.accountId,
    payerId: filters.payerId,
    keyword: filters.keyword,
  };
}

/**
 * 生成引用跳转地址。
 *
 * 列表引用按 filters 拼 /user 下钻；单笔引用额外带 billId 打开详情。
 * 单笔引用即使缺少时间边界也保留 billId，避免无法定位到具体账单。
 */
export function buildCitationUrl(citation: AiCitation): string {
  const base = buildBillDrilldownUrl(citationToDrilldownInput(citation));
  if (citation.target !== 'transaction' || !citation.transactionId) return base;
  if (!UUID_PATTERN.test(citation.transactionId)) return base;
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}billId=${encodeURIComponent(citation.transactionId)}`;
}

/** 解析 URL 上的 billId；只接受 UUID，非法值忽略。 */
export function readBillIdParam(value: string | null): string | null {
  return value && UUID_PATTERN.test(value) ? value : null;
}
