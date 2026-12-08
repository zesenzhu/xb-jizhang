import { Temporal } from '@js-temporal/polyfill';
import { resolveStatisticsDateRange } from '../statistics/statistics-date-range';
import type { StatisticsDateRangeQuery } from '../statistics/statistics.types';
import { parseYuanToCents } from './ai-amount';
import {
  AiToolArgumentError,
  type AiToolRange,
} from './ai-tool.types';

/** 语义范围解析后的统计查询和本地日期；startAt/endAt 用于引用下钻。 */
export interface ResolvedToolRange {
  query: StatisticsDateRangeQuery;
  startAt: string | null;
  endAt: string | null;
  fromDate: string | null;
  toDate: string | null;
  timezone: string;
  label: string;
}

/** 模型可传的筛选字段；只允许名称，不接受内部 ID。 */
export interface ToolFilterArgs {
  type?: 'EXPENSE' | 'INCOME';
  categoryName?: string;
  accountName?: string;
  payerName?: string;
  keyword?: string;
}

/** 账单检索参数；金额已转为整数分，limit 已限制在 1–20。 */
export interface SearchToolArgs extends ToolFilterArgs {
  range: ResolvedToolRange;
  minAmountCents?: number;
  maxAmountCents?: number;
  limit: number;
}

const allowedRanges = new Set<AiToolRange>([
  'current_week',
  'last_week',
  'current_month',
  'last_month',
  'current_year',
  'last_year',
  'last_30_days',
  'all',
  'custom',
]);

function invalid(message: string): never {
  throw new AiToolArgumentError('INVALID_ARGUMENT', message);
}

function readObject(raw: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    invalid('工具参数必须是对象');
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      invalid(`工具参数包含不允许的字段：${key}`);
    }
  }
  return record;
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') invalid(`${key} 必须是字符串`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) invalid(`${key} 超过长度上限`);
  return trimmed;
}

function readOptionalType(
  record: Record<string, unknown>,
): 'EXPENSE' | 'INCOME' | undefined {
  const value = record.type;
  if (value === undefined || value === null) return undefined;
  if (value !== 'EXPENSE' && value !== 'INCOME') invalid('type 必须是 EXPENSE 或 INCOME');
  return value;
}

function parsePlainDate(value: unknown, field: string): Temporal.PlainDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    invalid(`${field} 必须是 YYYY-MM-DD`);
  }
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    invalid(`${field} 不是有效日期`);
  }
}

function rangeQuery(
  range: AiToolRange,
  context: { timezone: string; today: Temporal.PlainDate },
  fromDate?: Temporal.PlainDate,
  toDate?: Temporal.PlainDate,
): StatisticsDateRangeQuery {
  if (range === 'custom') {
    if (!fromDate || !toDate) invalid('custom 必须同时提供 fromDate 和 toDate');
    return {
      period: 'RANGE',
      fromDate: fromDate.toString(),
      toDate: toDate.toString(),
    };
  }
  const today = context.today;
  switch (range) {
    case 'current_month':
      return { period: 'MONTH', anchorDate: today.toString() };
    case 'last_month': {
      const anchor = today.with({ day: 1 }).subtract({ months: 1 });
      return { period: 'MONTH', anchorDate: anchor.toString() };
    }
    case 'current_week':
      return { period: 'WEEK', anchorDate: today.toString() };
    case 'last_week':
      return {
        period: 'WEEK',
        anchorDate: today.subtract({ days: 7 }).toString(),
      };
    case 'current_year':
      return { period: 'YEAR', anchorDate: today.toString() };
    case 'last_year':
      return {
        period: 'YEAR',
        anchorDate: today.subtract({ years: 1 }).toString(),
      };
    case 'last_30_days':
      return {
        period: 'RANGE',
        fromDate: today.subtract({ days: 29 }).toString(),
        toDate: today.toString(),
      };
    case 'all':
      return { period: 'ALL' };
    default:
      invalid('不支持的 range');
  }
}

/**
 * 把模型选择的语义范围解析为统计查询和本地日期。
 *
 * 自然周期统一使用账本时区；未来日期不查询，跨越未来的自定义范围会被截到今天。
 */
export function resolveToolRange(
  raw: unknown,
  context: { timezone: string; today: string },
): ResolvedToolRange {
  const record = readObject(raw, ['range', 'fromDate', 'toDate']);
  const range = record.range;
  if (typeof range !== 'string' || !allowedRanges.has(range as AiToolRange)) {
    invalid('range 不在允许范围内');
  }
  const today = parsePlainDate(context.today, 'today');
  const toolRange = range as AiToolRange;
  const fromDate =
    record.fromDate === undefined ? undefined : parsePlainDate(record.fromDate, 'fromDate');
  const toDate =
    record.toDate === undefined ? undefined : parsePlainDate(record.toDate, 'toDate');

  if (range !== 'custom' && (fromDate || toDate)) {
    invalid('只有 custom 可以传 fromDate/toDate');
  }
  if (range === 'custom') {
    if (!fromDate || !toDate) invalid('custom 必须同时提供 fromDate 和 toDate');
    if (Temporal.PlainDate.compare(fromDate, today) > 0) {
      throw new AiToolArgumentError('FUTURE_RANGE', '该时间段还没有数据');
    }
    const effectiveTo =
      Temporal.PlainDate.compare(toDate, today) > 0 ? today : toDate;
    if (Temporal.PlainDate.compare(fromDate, effectiveTo) > 0) {
      throw new AiToolArgumentError('FUTURE_RANGE', '该时间段还没有数据');
    }
    return finalizeRange(
      rangeQuery(toolRange, { timezone: context.timezone, today }, fromDate, effectiveTo),
      context.timezone,
      toolRange,
    );
  }

  return finalizeRange(
    rangeQuery(toolRange, { timezone: context.timezone, today }),
    context.timezone,
    toolRange,
  );
}

function finalizeRange(
  query: StatisticsDateRangeQuery,
  timezone: string,
  range: AiToolRange,
): ResolvedToolRange {
  let resolved;
  try {
    resolved = resolveStatisticsDateRange(query, timezone);
  } catch {
    throw new AiToolArgumentError(
      'RANGE_TOO_BROAD',
      '查询范围过大，请缩小时间范围',
    );
  }
  const label =
    resolved.fromDate && resolved.toDate
      ? `${resolved.fromDate} 至 ${resolved.toDate}`
      : range === 'all'
        ? '全部时间'
        : '所请求的时间范围';
  return {
    query,
    startAt: resolved.startAt,
    endAt: resolved.endAt,
    fromDate: resolved.fromDate,
    toDate: resolved.toDate,
    timezone,
    label,
  };
}

/** 解析带账本上下文的统计筛选。 */
export function parseStatisticsArgs(
  raw: unknown,
  context: { timezone: string; today: string },
  options: { requireType?: boolean; extraKeys?: readonly string[] } = {},
): { filters: ToolFilterArgs; range: ResolvedToolRange } {
  const record = readObject(raw, [
    'range',
    'fromDate',
    'toDate',
    'type',
    'categoryName',
    'accountName',
    'payerName',
    'keyword',
    ...(options.extraKeys ?? []),
  ]);
  const range = resolveToolRange(
    { range: record.range, fromDate: record.fromDate, toDate: record.toDate },
    context,
  );
  const type = readOptionalType(record);
  if (options.requireType && !type) invalid('type 必填');
  return {
    filters: {
      ...(type === undefined ? {} : { type }),
      categoryName: readOptionalString(record, 'categoryName', 80),
      accountName: readOptionalString(record, 'accountName', 80),
      payerName: readOptionalString(record, 'payerName', 80),
      keyword: readOptionalString(record, 'keyword', 100),
    },
    range,
  };
}

/** 解析账单检索参数；金额区间按整数分校验，limit 最大 20。 */
export function parseSearchArgs(
  raw: unknown,
  context: { timezone: string; today: string },
): SearchToolArgs {
  const record = readObject(raw, [
    'range',
    'fromDate',
    'toDate',
    'type',
    'categoryName',
    'accountName',
    'payerName',
    'keyword',
    'minAmountYuan',
    'maxAmountYuan',
    'limit',
  ]);
  const range = resolveToolRange(
    { range: record.range, fromDate: record.fromDate, toDate: record.toDate },
    context,
  );
  const type = readOptionalType(record);
  const minRaw = readOptionalString(record, 'minAmountYuan', 20);
  const maxRaw = readOptionalString(record, 'maxAmountYuan', 20);
  const minAmountCents = minRaw === undefined ? undefined : parseYuanToCents(minRaw);
  const maxAmountCents = maxRaw === undefined ? undefined : parseYuanToCents(maxRaw);
  if (minAmountCents === null) invalid('minAmountYuan 格式不正确');
  if (maxAmountCents === null) invalid('maxAmountYuan 格式不正确');
  if (
    minAmountCents !== undefined &&
    maxAmountCents !== undefined &&
    minAmountCents > maxAmountCents
  ) {
    invalid('金额下限不能大于上限');
  }
  const limitValue = record.limit;
  let limit = 20;
  if (limitValue !== undefined) {
    if (typeof limitValue !== 'number' || !Number.isInteger(limitValue)) {
      invalid('limit 必须是整数');
    }
    if (limitValue < 1 || limitValue > 20) invalid('limit 必须在 1–20 之间');
    limit = limitValue;
  }
  return {
    range,
    limit,
    ...(type === undefined ? {} : { type }),
    categoryName: readOptionalString(record, 'categoryName', 80),
    accountName: readOptionalString(record, 'accountName', 80),
    payerName: readOptionalString(record, 'payerName', 80),
    keyword: readOptionalString(record, 'keyword', 100),
    ...(minAmountCents == null ? {} : { minAmountCents }),
    ...(maxAmountCents == null ? {} : { maxAmountCents }),
  };
}

/** 解析单笔详情参数；只接受本请求生成的 opaque ref。 */
export function parseTransactionRef(raw: unknown): string {
  const record = readObject(raw, ['transactionRef']);
  const value = readOptionalString(record, 'transactionRef', 64);
  if (!value) invalid('transactionRef 必填');
  return value;
}

/** 解析名称候选查询参数。 */
export function parseResolveNamesArgs(raw: unknown): {
  kind: 'category' | 'account' | 'member';
  query?: string;
  type?: 'EXPENSE' | 'INCOME';
} {
  const record = readObject(raw, ['kind', 'query', 'type']);
  const kind = record.kind;
  if (kind !== 'category' && kind !== 'account' && kind !== 'member') {
    invalid('kind 必须是 category、account 或 member');
  }
  return {
    kind,
    query: readOptionalString(record, 'query', 80),
    type: readOptionalType(record),
  };
}
