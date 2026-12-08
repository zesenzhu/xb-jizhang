import {
  AI_ERROR_CODES,
  type AiErrorCode,
} from './ai.constants';
import {
  AiProxyException,
  AiTransportError,
  createAiError,
} from './ai.errors';

/** 上游调用场景；同一个 404 在模型列表和对话中的含义不同。 */
export type AiUpstreamContext = 'models' | 'test' | 'chat';

/** 映射上游错误所需的最小输入；secret 只用于脱敏，不会被记录。 */
export interface AiUpstreamErrorInput {
  status: number;
  body?: unknown;
  retryAfter?: string | string[] | null;
  context: AiUpstreamContext;
  /** 数据模式请求：用于识别模型不支持 tools 的 400/422。 */
  toolMode?: boolean;
  /** 仅用于从上游文案中抹掉 Key，不能写入日志或响应。 */
  secret?: string;
}

interface UpstreamErrorInfo {
  code?: string;
  type?: string;
  message?: string;
}

/** 上游 400/422 的可展示分类；前端据此决定新建对话、换问题还是修改配置。 */
export type UpstreamRejectReason =
  | 'context_length'
  | 'content_filter'
  | 'invalid_request';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 兼容 OpenAI 风格 { error: {...} }、直接对象和纯文本错误体。 */
function extractErrorInfo(body: unknown): UpstreamErrorInfo {
  if (typeof body === 'string') return { message: body };
  if (!isRecord(body)) return {};
  if (typeof body.error === 'string') return { message: body.error };
  const candidate = isRecord(body.error) ? body.error : body;
  return {
    code: typeof candidate.code === 'string' ? candidate.code : undefined,
    type: typeof candidate.type === 'string' ? candidate.type : undefined,
    message: typeof candidate.message === 'string' ? candidate.message : undefined,
  };
}

function errorHaystack(info: UpstreamErrorInfo): string {
  return [info.code, info.type, info.message]
    .filter((item): item is string => typeof item === 'string')
    .join(' ')
    .toLowerCase();
}

/** 有的网关把限流放在 400 里，因此不能只看 HTTP 状态码。 */
function isRateLimited(info: UpstreamErrorInfo): boolean {
  const haystack = errorHaystack(info);
  return haystack.includes('rate_limit') || haystack.includes('insufficient_quota');
}

/** 兼容 model_not_found 等错误码，以及只给自然语言 message 的网关。 */
function isToolsUnsupported(info: UpstreamErrorInfo): boolean {
  const haystack = errorHaystack(info);
  return (
    (haystack.includes('tool') || haystack.includes('function calling')) &&
    (haystack.includes('not support') ||
      haystack.includes('unsupported') ||
      haystack.includes('does not support'))
  );
}

function isModelNotFound(info: UpstreamErrorInfo): boolean {
  const haystack = errorHaystack(info);
  if (haystack.includes('model_not_found') || haystack.includes('model_not_supported')) {
    return true;
  }
  return (
    haystack.includes('model') &&
    (haystack.includes('not found') ||
      haystack.includes('does not exist') ||
      haystack.includes('not exist'))
  );
}

/** 用错误码/类型/文案中的关键词区分上下文超限、内容过滤和普通参数错误。 */
function classifyRejectReason(info: UpstreamErrorInfo): UpstreamRejectReason {
  const haystack = errorHaystack(info);
  if (
    haystack.includes('context_length') ||
    haystack.includes('context length') ||
    haystack.includes('maximum context') ||
    haystack.includes('too many tokens')
  ) {
    return 'context_length';
  }
  if (
    haystack.includes('content_filter') ||
    haystack.includes('content filter') ||
    haystack.includes('safety')
  ) {
    return 'content_filter';
  }
  return 'invalid_request';
}

/** 清理上游错误文案：控制字符、超长和 Key 都不能进入响应。 */
export function sanitizeDetail(
  value: string | undefined,
  secret?: string,
): string | undefined {
  if (!value) return undefined;
  const masked =
    secret && secret.length >= 4 ? value.split(secret).join('***') : value;
  const text = Array.from(masked)
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f ? ' ' : char;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return undefined;
  const characters = Array.from(text);
  return characters.length > 200
    ? `${characters.slice(0, 200).join('')}…`
    : text;
}

/** 等待时间限制在 1–300 秒，避免上游返回异常大的 Retry-After 让前端长期不可用。 */
function clampRetryAfter(seconds: number): number {
  return Math.min(300, Math.max(1, Math.ceil(seconds)));
}

/** 上游 Retry-After 支持秒数或 HTTP-date，统一转为 1–300 秒。 */
export function parseRetryAfterSeconds(
  value: string | string[] | null | undefined,
  now: number = Date.now(),
): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return clampRetryAfter(Number(trimmed));
  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) return null;
  return clampRetryAfter((timestamp - now) / 1000);
}

/**
 * 把上游状态码和错误体映射为稳定的业务错误。
 *
 * 上游 401 不能直接变成 401，否则前端会把“模型 Key 无效”误判为登录失效。
 */
export function mapUpstreamError(input: AiUpstreamErrorInput): AiProxyException {
  const info = extractErrorInfo(input.body);
  const retryAfterSeconds = parseRetryAfterSeconds(input.retryAfter);
  const detail = sanitizeDetail(info.message, input.secret);
  const withDetail = detail ? { detail } : {};

  // 上游 Key 失效不能用 401 表达：前端的全局拦截器会误判为登录失效并跳登录页。
  if (input.status === 401 || input.status === 403) {
    return createAiError(AI_ERROR_CODES.UPSTREAM_UNAUTHORIZED);
  }
  // 先识别限流：部分网关用 400 + rate_limit_exceeded，而不是 429。
  if (input.status === 429 || isRateLimited(info)) {
    return createAiError(AI_ERROR_CODES.UPSTREAM_RATE_LIMITED, {
      data: retryAfterSeconds === null ? null : { retryAfterSeconds },
    });
  }
  if (input.status === 404 || input.status === 405) {
    // 模型列表 404/405 表示地址不支持该端点，对话 404 才可能是模型不存在。
    if (input.context === 'models') {
      return createAiError(AI_ERROR_CODES.MODELS_UNSUPPORTED);
    }
    if (isModelNotFound(info)) {
      return createAiError(AI_ERROR_CODES.MODEL_NOT_FOUND);
    }
    return createAiError(AI_ERROR_CODES.UPSTREAM_REJECTED, {
      data: { reason: 'invalid_request', ...withDetail },
    });
  }
  if (input.status >= 300 && input.status < 400) {
    return createAiError(AI_ERROR_CODES.UPSTREAM_REDIRECT);
  }
  if (input.status >= 500) {
    return createAiError(AI_ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
  if (input.status >= 400) {
    if (
      input.toolMode &&
      (input.status === 400 || input.status === 422) &&
      isToolsUnsupported(info)
    ) {
      return createAiError(AI_ERROR_CODES.MODEL_TOOLS_UNSUPPORTED);
    }
    if (isModelNotFound(info)) {
      return createAiError(AI_ERROR_CODES.MODEL_NOT_FOUND);
    }
    const reason = classifyRejectReason(info);
    if (reason === 'context_length') {
      return createAiError(AI_ERROR_CODES.UPSTREAM_REJECTED, {
        message: '当前对话过长，请新建对话',
        data: { reason, ...withDetail },
      });
    }
    if (reason === 'content_filter') {
      return createAiError(AI_ERROR_CODES.UPSTREAM_REJECTED, {
        message: '内容被模型服务安全策略拒绝',
        data: { reason, ...withDetail },
      });
    }
    return createAiError(AI_ERROR_CODES.UPSTREAM_REJECTED, {
      data: { reason, ...withDetail },
    });
  }
  return createAiError(AI_ERROR_CODES.UPSTREAM_INVALID_RESPONSE);
}

/** 传输层错误到业务错误的唯一映射。 */
export function mapTransportError(error: unknown): AiProxyException {
  if (error instanceof AiProxyException) return error;
  if (error instanceof AiTransportError) {
    // ABORTED 正常由调用方静默结束；这里兜底为网络错误，避免裸异常穿透到全局过滤器。
    const mapping: Record<AiTransportError['kind'], AiErrorCode> = {
      CONNECT_TIMEOUT: AI_ERROR_CODES.CONNECT_TIMEOUT,
      FIRST_BYTE_TIMEOUT: AI_ERROR_CODES.FIRST_BYTE_TIMEOUT,
      IDLE_TIMEOUT: AI_ERROR_CODES.IDLE_TIMEOUT,
      TOTAL_TIMEOUT: AI_ERROR_CODES.TOTAL_TIMEOUT,
      ABORTED: AI_ERROR_CODES.NETWORK_ERROR,
      NETWORK: AI_ERROR_CODES.NETWORK_ERROR,
      RESPONSE_TOO_LARGE: AI_ERROR_CODES.RESPONSE_TOO_LARGE,
      STREAM_INTERRUPTED: AI_ERROR_CODES.STREAM_INTERRUPTED,
    };
    return createAiError(mapping[error.kind]);
  }
  return createAiError(AI_ERROR_CODES.NETWORK_ERROR);
}
