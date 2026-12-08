import type { AccountSummary } from '../account/account.types';
import type { CategorySummary } from '../category/category.types';
import type { LedgerMemberSummary } from '../ledger-member/ledger-member.types';
import type { AiCitation, AiLedgerContext } from './ai.types';

/** 第八期注册给模型的核心只读工具；P1 工具在稳定后再注册。 */
export type AiToolName =
  | 'get_ledger_context'
  | 'get_statistics_overview'
  | 'get_category_breakdown'
  | 'get_trend'
  | 'get_period_summary'
  | 'search_transactions'
  | 'get_transaction'
  | 'resolve_ledger_names';

/** 服务端解析后的时间范围，模型只能选择语义范围。 */
export type AiToolRange =
  | 'current_week'
  | 'last_week'
  | 'current_month'
  | 'last_month'
  | 'current_year'
  | 'last_year'
  | 'last_30_days'
  | 'all'
  | 'custom';

/** 工具成功的模型可见结果；data 只含名称和元字符串金额，不含内部 ID。 */
export interface AiToolEnvelopeSuccess {
  ok: true;
  data: Record<string, unknown>;
  truncated: boolean;
}

/** 可恢复工具错误；由模型继续追问或说明，不直接变成 HTTP 500。 */
export interface AiToolEnvelopeFailure {
  ok: false;
  error: {
    code: string;
    message: string;
    candidates?: string[];
  };
}

export type AiToolEnvelope = AiToolEnvelopeSuccess | AiToolEnvelopeFailure;

/** 一次工具执行的内部结果：模型只拿 envelope，引用单独留给前端。 */
export interface AiToolExecution {
  envelope: AiToolEnvelope;
  citations: AiCitation[];
  label: string;
  doneLabel: string;
}

/** 单次请求的工具上下文：账本、备注开关、opaque ref 和字典缓存。 */
export interface AiToolContext {
  userId: string;
  ledger: AiLedgerContext;
  includeNotes: boolean;
  nextRef: number;
  citationSeq: number;
  refs: Map<string, string>;
  categories?: CategorySummary[];
  accounts?: AccountSummary[];
  members?: LedgerMemberSummary[];
}

/** 服务端内部的工具参数/名称错误；可恢复错误回填模型，基础设施错误由循环终止。 */
export class AiToolArgumentError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly candidates?: string[],
  ) {
    super(message);
    this.name = 'AiToolArgumentError';
  }
}
