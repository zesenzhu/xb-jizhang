/**
 * AI 助手 API 适配层。
 *
 * - 模型列表/测试连接走 Axios（复用统一错误转换与 401 刷新）；
 * - 对话是 POST + SSE，必须用 fetch 读取 ReadableStream，EventSource 不支持请求体；
 * - 页面和 Hook 不直接拼接 `/api/ai/*` 路径，也不直接读取 API Key。
 */

import { userClient } from './user-client';
import { ApiRequestError } from './errors';
import type { ApiSuccessResponse } from './auth-types';
import type {
  AiChatRequest,
  AiChatStreamEvent,
  AiModelListResponse,
  AiModelsRequest,
  AiTestRequest,
  AiTestResponse,
} from './ai-types';
import { createSseParser, parseChatEvent, type RawSseEvent } from '@/lib/ai/sse';
import type { AiErrorKind } from '@/lib/ai/ai-error';
import { resolveApiBaseUrl } from './api-base';

export type AiStreamErrorKind = Extract<
  AiErrorKind,
  | 'network'
  | 'connect-timeout'
  | 'first-byte-timeout'
  | 'idle-timeout'
  | 'total-timeout'
  | 'bad-response'
  | 'empty-response'
  | 'interrupted'
>;

/** 流式失败：区分网络、超时、空响应和中断，便于页面给出不同的恢复动作。 */
export class AiStreamError extends Error {
  readonly kind: AiStreamErrorKind;
  readonly code: number | null;

  constructor(kind: AiStreamErrorKind, message: string, code: number | null = null) {
    super(message);
    this.name = 'AiStreamError';
    this.kind = kind;
    this.code = code;
  }
}

export class AiAbortError extends Error {
  constructor() {
    super('已停止生成');
    this.name = 'AbortError';
  }
}

export function isAiAbortError(error: unknown): boolean {
  return error instanceof AiAbortError || (error instanceof Error && error.name === 'AbortError');
}

function unwrap<T>(response: { data: ApiSuccessResponse<T> }): T {
  return response.data.data;
}

export async function fetchAiModels(input: AiModelsRequest): Promise<AiModelListResponse> {
  return unwrap(
    await userClient.post<ApiSuccessResponse<AiModelListResponse>>('/ai/models', input),
  );
}

export async function testAiConnection(input: AiTestRequest): Promise<AiTestResponse> {
  return unwrap(await userClient.post<ApiSuccessResponse<AiTestResponse>>('/ai/test', input));
}

export interface AiStreamHandlers {
  onMeta?: (model: string) => void;
  onDelta?: (content: string) => void;
  onDone?: (finishReason: string | null) => void;
  onErrorEvent?: (event: Extract<AiChatStreamEvent, { type: 'error' }>) => void;
}

export interface AiStreamTimeouts {
  connectMs: number;
  firstByteMs: number;
  idleMs: number;
  totalMs: number;
}

/** 与后端 50401–50404 对齐，前端提前中止并给出可理解的超时提示。 */
export const DEFAULT_AI_STREAM_TIMEOUTS: AiStreamTimeouts = {
  connectMs: 15_000,
  firstByteMs: 60_000,
  idleMs: 60_000,
  totalMs: 600_000,
};

export interface StreamAiChatOptions extends AiStreamHandlers {
  signal?: AbortSignal;
  timeouts?: Partial<AiStreamTimeouts>;
  fetchImpl?: typeof fetch;
  /** 仅供测试注入；默认走现有的 /api/auth/refresh。 */
  refreshSession?: () => Promise<void>;
}

function isApiErrorBody(value: unknown): value is {
  success: false;
  code: number;
  message: string;
  data: unknown;
} {
  if (typeof value !== 'object' || value === null) return false;
  const body = value as Record<string, unknown>;
  return body.success === false && typeof body.code === 'number' && typeof body.message === 'string';
}

async function readApiErrorResponse(response: Response): Promise<ApiRequestError> {
  try {
    const body: unknown = await response.json();
    if (isApiErrorBody(body)) return new ApiRequestError(body, response.status);
  } catch {
    // 非 JSON 错误体走下面的兜底。
  }
  return new ApiRequestError(
    {
      success: false,
      code: response.status,
      message: '请求失败，请稍后重试',
      data: null,
    },
    response.status,
  );
}

function defaultRefreshSession(): Promise<void> {
  return userClient.post('/auth/refresh').then(() => undefined);
}

export async function streamAiChat(
  input: AiChatRequest,
  options: StreamAiChatOptions = {},
): Promise<void> {
  const timeouts: AiStreamTimeouts = { ...DEFAULT_AI_STREAM_TIMEOUTS, ...options.timeouts };
  const fetchImpl = options.fetchImpl ?? fetch;
  const refreshSession = options.refreshSession ?? defaultRefreshSession;

  const attempt = async (allowRefresh: boolean): Promise<void> => {
    if (options.signal?.aborted) throw new AiAbortError();

    const controller = new AbortController();
    let abortedBy: 'external' | AiStreamErrorKind | null = null;
    let totalTimer: ReturnType<typeof setTimeout> | null = null;
    let connectTimer: ReturnType<typeof setTimeout> | null = null;
    let firstByteTimer: ReturnType<typeof setTimeout> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let finished = false;
    let gotDelta = false;

    const clearTimers = (): void => {
      if (totalTimer) clearTimeout(totalTimer);
      if (connectTimer) clearTimeout(connectTimer);
      if (firstByteTimer) clearTimeout(firstByteTimer);
      if (idleTimer) clearTimeout(idleTimer);
      totalTimer = null;
      connectTimer = null;
      firstByteTimer = null;
      idleTimer = null;
    };

    const abortWith = (kind: AiStreamErrorKind): void => {
      abortedBy = kind;
      controller.abort();
    };

    const onExternalAbort = (): void => {
      abortedBy = 'external';
      controller.abort();
    };
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    totalTimer = setTimeout(() => abortWith('total-timeout'), timeouts.totalMs);
    connectTimer = setTimeout(() => abortWith('connect-timeout'), timeouts.connectMs);

    try {
      // 与 Axios 使用同一个 base：本地开发直连 8091，生产走同源 /api。
      const response = await fetchImpl(`${resolveApiBaseUrl()}/ai/chat`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'Cache-Control': 'no-store',
        },
        body: JSON.stringify(input),
        signal: controller.signal,
      });

      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }

      if (response.status === 401 && allowRefresh) {
        clearTimers();
        await refreshSession();
        return await attempt(false);
      }

      if (!response.ok) {
        throw await readApiErrorResponse(response);
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('text/event-stream') || !response.body) {
        throw new AiStreamError('bad-response', '模型服务返回了无法解析的响应');
      }

      firstByteTimer = setTimeout(() => abortWith('first-byte-timeout'), timeouts.firstByteMs);
      idleTimer = setTimeout(() => abortWith('idle-timeout'), timeouts.idleMs);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser();

      const handleRawEvents = (rawEvents: RawSseEvent[]): void => {
        for (const raw of rawEvents) {
          const event = parseChatEvent(raw);
          if (!event) continue;

          if (firstByteTimer) {
            clearTimeout(firstByteTimer);
            firstByteTimer = null;
          }
          if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = setTimeout(() => abortWith('idle-timeout'), timeouts.idleMs);
          }

          switch (event.type) {
            case 'meta':
              options.onMeta?.(event.model);
              break;
            case 'delta':
              gotDelta = true;
              options.onDelta?.(event.content);
              break;
            case 'done':
              finished = true;
              options.onDone?.(event.finishReason);
              return;
            case 'error':
              finished = true;
              options.onErrorEvent?.(event);
              return;
          }
        }
      };

      while (!finished) {
        const { done, value } = await reader.read();
        if (done) break;
        handleRawEvents(parser.push(decoder.decode(value, { stream: true })));
      }

      if (!finished) {
        handleRawEvents(parser.flush());
      }

      if (finished) return;
      if (gotDelta) {
        throw new AiStreamError('interrupted', '生成连接中断，已生成的内容已保留');
      }
      throw new AiStreamError('empty-response', '模型未返回内容');
    } catch (error) {
      if (error instanceof ApiRequestError || error instanceof AiStreamError) throw error;
      if (abortedBy === 'external') throw new AiAbortError();
      if (abortedBy) throw new AiStreamError(abortedBy, '请求超时');
      throw new AiStreamError('network', '无法连接模型服务');
    } finally {
      clearTimers();
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  };

  await attempt(true);
}
