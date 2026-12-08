/**
 * SSE 增量解析。
 *
 * 后端把上游 OpenAI 兼容分片归一化为 `meta` / `delta` / `done` / `error` 事件，
 * 心跳是注释行 `: ping`（docs/api/AI助手接口.md §6.1）。
 * 解析器按空行分帧、支持任意分片边界和 CRLF；`parseChatEvent` 再把 data 转成强类型事件。
 */

import type { AiChatStreamEvent } from '@/lib/api/ai-types';

export interface RawSseEvent {
  event: string;
  data: string;
}

export interface SseParser {
  push(chunk: string): RawSseEvent[];
  flush(): RawSseEvent[];
}

interface ParsedBlock {
  event: string | null;
  dataLines: string[];
}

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

export function createSseParser(): SseParser {
  let buffer = '';

  const drain = (final: boolean): RawSseEvent[] => {
    // 统一换行，避免 CRLF 让空行检测失效。
    buffer = buffer.replace(/\r\n/g, '\n');
    const events: RawSseEvent[] = [];
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = parseBlock(block);
      if (event) events.push(event);
      boundary = buffer.indexOf('\n\n');
    }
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

/** 把单条归一化 SSE 事件转成强类型；未知事件、空 data、非法 JSON 一律丢弃。 */
export function parseChatEvent(raw: RawSseEvent): AiChatStreamEvent | null {
  if (raw.data.length === 0) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(raw.data);
  } catch {
    return null;
  }
  if (!isRecord(payload)) return null;

  switch (raw.event) {
    case 'meta': {
      const model = payload.model;
      return typeof model === 'string' && model.length > 0 ? { type: 'meta', model } : null;
    }
    case 'delta': {
      const content = payload.content;
      return typeof content === 'string' && content.length > 0
        ? { type: 'delta', content }
        : null;
    }
    case 'done':
      return { type: 'done', finishReason: asNullableString(payload.finishReason) };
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
