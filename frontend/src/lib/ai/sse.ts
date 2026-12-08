/**
 * SSE 增量解析。
 *
 * 后端把上游 OpenAI 兼容分片归一化为 `meta` / `delta` / `done` / `error` 事件，
 * 心跳是注释行 `: ping`（docs/api/AI助手接口.md §6.1）。
 * 解析器按空行分帧、支持任意分片边界和 CRLF；`parseChatEvent` 再把 data 转成强类型事件。
 */

import type {
  AiChatStreamEvent,
  AiCitation,
  AiLedgerContext,
} from '@/lib/api/ai-types';

/**
 * 单条原始 SSE 事件：event 为事件名，data 为多行 data 拼成的原始文本。
 */
export interface RawSseEvent {
  event: string;
  data: string;
}

/**
 * 增量解析器接口。
 * push 接收任意分片的文本并返回已完整的事件；flush 处理流结束时残留的最后一段。
 */
export interface SseParser {
  push(chunk: string): RawSseEvent[];
  flush(): RawSseEvent[];
}

interface ParsedBlock {
  event: string | null;
  dataLines: string[];
}

/**
 * 解析单个 SSE 帧：收集 event 与多行 data，忽略注释行。
 * 只有 event/data 都没有的帧返回 null，心跳不会被当成事件。
 */
function parseBlock(block: string): RawSseEvent | null {
  const parsed: ParsedBlock = { event: null, dataLines: [] };
  for (const line of block.split('\n')) {
    if (line.length === 0 || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') parsed.event = value;
    else if (field === 'data') parsed.dataLines.push(value);
  }
  if (parsed.event === null && parsed.dataLines.length === 0) return null;
  return { event: parsed.event ?? 'message', data: parsed.dataLines.join('\n') };
}

/**
 * 创建 SSE 增量解析器。
 * 按空行分帧、忽略 `:` 注释心跳、支持 CRLF 和跨 chunk 半包；不在此处解析 JSON。
 */
export function createSseParser(): SseParser {
  let buffer = '';

  const drain = (final: boolean): RawSseEvent[] => {
    // 统一换行，避免 CRLF 让空行检测失效。
    buffer = buffer.replace(/\r\n/g, '\n');
    const events: RawSseEvent[] = [];
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      // 只消费已经以空行结束的帧；未结束的尾部留到 flush，防止半包被提前解析。
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = parseBlock(block);
      if (event) events.push(event);
      boundary = buffer.indexOf('\n\n');
    }
    // 流可能没有以空行结尾，flush 时把最后一段也按一帧处理，否则会丢 done/error。
    if (final && buffer.length > 0) {
      const event = parseBlock(buffer);
      buffer = '';
      if (event) events.push(event);
    }
    return events;
  };

  return {
    push(chunk: string): RawSseEvent[] {
      buffer += chunk;
      return drain(false);
    },
    flush(): RawSseEvent[] {
      return drain(true);
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * 把原始事件转成强类型对话事件。
 * 未知事件、空 data、非法 JSON 或缺字段一律返回 null，避免异常数据进入渲染层。
 */
export function parseChatEvent(raw: RawSseEvent): AiChatStreamEvent | null {
  if (raw.data.length === 0) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(raw.data);
  } catch {
    return null;
  }
  if (!isRecord(payload)) return null;

  // 事件名由后端归一化，前端不做 OpenAI 原始分片兼容；各字段仍按 unknown 逐项收窄。
  switch (raw.event) {
    case 'meta': {
      const model = payload.model;
      if (typeof model !== 'string' || model.length === 0) return null;
      const ledger = parseLedgerContext(payload.ledger);
      return {
        type: 'meta',
        model,
        ...(payload.dataMode === true ? { dataMode: true } : {}),
        ...(ledger ? { ledger } : {}),
      };
    }
    case 'tool': {
      const phase = payload.phase;
      const label = payload.label;
      if (
        (phase === 'start' || phase === 'done' || phase === 'error') &&
        typeof label === 'string' &&
        label.length > 0
      ) {
        return { type: 'tool', phase, label };
      }
      return null;
    }
    case 'delta': {
      const content = payload.content;
      return typeof content === 'string' && content.length > 0
        ? { type: 'delta', content }
        : null;
    }
    case 'done': {
      const citations = parseCitations(payload.citations);
      return {
        type: 'done',
        finishReason: asNullableString(payload.finishReason),
        ...(citations ? { citations } : {}),
        ...(typeof payload.dataAsOf === 'string' ? { dataAsOf: payload.dataAsOf } : {}),
      };
    }
    case 'error': {
      const code = payload.code;
      const message = payload.message;
      if (typeof code !== 'number' || typeof message !== 'string') return null;
      return {
        type: 'error',
        code,
        message,
        retryAfterSeconds: asNullableNumber(payload.retryAfterSeconds),
        reason: asNullableString(payload.reason),
      };
    }
    default:
      return null;
  }
}

function parseLedgerContext(value: unknown): AiLedgerContext | null {
  if (!isRecord(value)) return null;
  const role = value.role;
  if (
    typeof value.name !== 'string' ||
    typeof value.currency !== 'string' ||
    typeof value.timezone !== 'string' ||
    typeof value.readonly !== 'boolean' ||
    (role !== 'OWNER' && role !== 'EDITOR' && role !== 'VIEWER')
  ) {
    return null;
  }
  return {
    name: value.name,
    currency: value.currency,
    timezone: value.timezone,
    role,
    readonly: value.readonly,
  };
}

function nullableUuid(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** 引用按逐字段白名单解析；非法条目丢弃，不能因为一条坏引用让整条回答失败。 */
function parseCitations(value: unknown): AiCitation[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const citations: AiCitation[] = [];
  for (const item of value) {
    if (!isRecord(item) || !isRecord(item.filters)) continue;
    const { id, label, ledgerId, target, transactionId } = item;
    if (
      typeof id !== 'string' ||
      typeof label !== 'string' ||
      typeof ledgerId !== 'string' ||
      (target !== 'transactions' && target !== 'transaction')
    ) {
      continue;
    }
    const filters = item.filters;
    const type = filters.type;
    citations.push({
      id,
      label,
      ledgerId,
      target,
      filters: {
        startAt: asNullableString(filters.startAt),
        endAt: asNullableString(filters.endAt),
        type: type === 'EXPENSE' || type === 'INCOME' ? type : null,
        categoryId: nullableUuid(filters.categoryId),
        categoryRootId: nullableUuid(filters.categoryRootId),
        uncategorized: typeof filters.uncategorized === 'boolean' ? filters.uncategorized : null,
        accountId: nullableUuid(filters.accountId),
        payerId: nullableUuid(filters.payerId),
        keyword: asNullableString(filters.keyword),
      },
      transactionId: nullableUuid(transactionId),
    });
  }
  return citations;
}
