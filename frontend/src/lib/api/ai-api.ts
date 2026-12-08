/**
 * AI 助手 API 适配层。
 *
 * - 模型列表/测试连接走 Axios（复用统一错误转换与 401 刷新）；
 * - 对话是 POST + SSE，必须用 fetch 读取 ReadableStream，EventSource 不支持请求体；
 * - 页面和 Hook 不直接拼接 `/api/ai/*` 路径，也不直接读取 API Key。
 */

import { refreshUserSession, userClient } from './user-client';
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

/**
 * 流式失败类型。
 * 与 mapAiError 的客户端 kind 对齐，页面据此展示超时、空响应或中断。
 */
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
/**
 * 流式请求的可预期失败。
 * kind 决定提示与恢复动作；code 只有在上游给出业务码时才存在。
 */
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

/**
 * 用户主动停止或离开页面导致的中止。
 * 单独成类，避免被当成网络失败展示为“请求失败”。
 */
export class AiAbortError extends Error {
  constructor() {
    super('已停止生成');
    this.name = 'AbortError';
  }
}

/**
 * 判断是否为主动中止。
 * 页面据此把消息标记为“已停止”而不是“生成失败”。
 */
export function isAiAbortError(error: unknown): boolean {
  return error instanceof AiAbortError || (error instanceof Error && error.name === 'AbortError');
}

/**
 * 取出统一响应外壳里的 data；失败响应由 Axios 拦截器转成 ApiRequestError。
 */
function unwrap<T>(response: { data: ApiSuccessResponse<T> }): T {
  return response.data.data;
}

/**
 * 获取模型列表。
 * 使用 Axios 复用统一 401 刷新与错误转换；响应返回服务端归一化后的 baseUrl。
 */
export async function fetchAiModels(input: AiModelsRequest): Promise<AiModelListResponse> {
  return unwrap(
    await userClient.post<ApiSuccessResponse<AiModelListResponse>>('/ai/models', input),
  );
}

/**
 * 测试地址、Key 和模型是否可用。
 * 服务端会先查模型列表，列表不可用时改发最小对话请求，前端不自行 ping。
 */
export async function testAiConnection(input: AiTestRequest): Promise<AiTestResponse> {
  return unwrap(await userClient.post<ApiSuccessResponse<AiTestResponse>>('/ai/test', input));
}

/**
 * 流式事件回调。
 * meta 记录实际模型；delta 追加文本；done 结束；error 事件结束并按业务码提示。
 */
export interface AiStreamHandlers {
  onMeta?: (event: Extract<AiChatStreamEvent, { type: 'meta' }>) => void;
  onTool?: (event: Extract<AiChatStreamEvent, { type: 'tool' }>) => void;
  onDelta?: (content: string) => void;
  onDone?: (event: Extract<AiChatStreamEvent, { type: 'done' }>) => void;
  onErrorEvent?: (event: Extract<AiChatStreamEvent, { type: 'error' }>) => void;
}

/**
 * 流式超时配置，单位毫秒；与后端 50401–50404 对齐。
 */
export interface AiStreamTimeouts {
  connectMs: number;
  firstByteMs: number;
  idleMs: number;
  totalMs: number;
}

/** 与后端 50401–50404 对齐，前端提前中止并给出可理解的超时提示。 */
/**
 * 默认超时：连接 15s、首包 60s、空闲 60s、单次对话总时长 600s。
 */
export const DEFAULT_AI_STREAM_TIMEOUTS: AiStreamTimeouts = {
  connectMs: 15_000,
  firstByteMs: 60_000,
  idleMs: 60_000,
  totalMs: 600_000,
};

/**
 * 流式对话选项。
 * signal 用于停止/卸载中止；fetchImpl 与 refreshSession 仅供测试注入。
 */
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

/**
 * 读取流开始前的 JSON 错误体。
 * 非 JSON 或结构不符时退化为按 HTTP 状态构造错误，保证调用方始终拿到 ApiRequestError。
 */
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

// 默认刷新会话：与 Axios 使用同一 /api 前缀，复用现有 refresh Cookie。
function defaultRefreshSession(): Promise<void> {
  // 与 Axios 共用单飞刷新，避免两个请求同时轮换 refresh token 导致其中一个失效。
  return refreshUserSession();
}

/**
 * 发起 SSE 对话并逐事件回调。
 * 使用 fetch 读取 ReadableStream（EventSource 不支持 POST），自行分帧；
 * 连接 15s、首包 60s、空闲 60s、总时长 600s 超时；本服务 401 刷新一次；不自动重试。
 */
export async function streamAiChat(
  input: AiChatRequest,
  options: StreamAiChatOptions = {},
): Promise<void> {
  const timeouts: AiStreamTimeouts = { ...DEFAULT_AI_STREAM_TIMEOUTS, ...options.timeouts };
  const fetchImpl = options.fetchImpl ?? fetch;
  const refreshSession = options.refreshSession ?? defaultRefreshSession;

  // 一次尝试：独立 AbortController 与计时器；401 刷新后只允许再试一次。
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

    // 外部中止（停止/卸载）与超时都通过同一个 controller 取消，catch 中再区分展示。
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

      // 只有本服务登录态 401 才刷新重试；上游 Key 无效由后端映射为 50201。
      if (response.status === 401 && allowRefresh) {
        clearTimers();
        await refreshSession();
        return await attempt(false);
      }

      if (!response.ok) {
        throw await readApiErrorResponse(response);
      }

      // 流开始前的错误是普通 JSON；Content-Type 不对说明拿到的是错误页或代理响应。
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
              options.onMeta?.(event);
              break;
            case 'tool':
              options.onTool?.(event);
              break;
            case 'delta':
              gotDelta = true;
              options.onDelta?.(event.content);
              break;
            case 'done':
              finished = true;
              options.onDone?.(event);
              return;
            case 'error':
              finished = true;
              options.onErrorEvent?.(event);
              return;
          }
        }
      };

      while (!finished) {
        // 边读边解析：delta 到达即回调，不等待整段响应，保证流式体验。
        const { done, value } = await reader.read();
        if (done) break;
        handleRawEvents(parser.push(decoder.decode(value, { stream: true })));
      }

      if (!finished) {
        handleRawEvents(parser.flush());
      }

      // 没有 done/error 就断流：有内容按中断保留，没内容按空响应处理。
      if (finished) return;
      if (gotDelta) {
        throw new AiStreamError('interrupted', '生成连接中断，已生成的内容已保留');
      }
      throw new AiStreamError('empty-response', '模型未返回内容');
    } catch (error) {
      // 主动中止、超时、网络失败要区分，页面分别标记“已停止”“超时”“生成失败”。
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
