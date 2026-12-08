import { HttpException, HttpStatus } from '@nestjs/common';
import {
  AI_ERROR_MESSAGES,
  type AiErrorCode,
} from './ai.constants';

/** 业务错误码到 HTTP 状态的唯一映射，避免各层重复判断。 */
function httpStatusForCode(code: AiErrorCode): HttpStatus {
  if (code === 50301) return HttpStatus.SERVICE_UNAVAILABLE;
  if (code === 40311) return HttpStatus.FORBIDDEN;
  if (code >= 50400 && code < 50500) return HttpStatus.GATEWAY_TIMEOUT;
  if (code >= 50200 && code < 50300) return HttpStatus.BAD_GATEWAY;
  if (code >= 42900 && code < 43000) return HttpStatus.TOO_MANY_REQUESTS;
  return HttpStatus.BAD_REQUEST;
}

/**
 * AI 转发业务异常。
 *
 * 只携带固定中文文案和可展示的结构化数据；上游原始错误、URL、Key 和正文不得放入 message 或 data。
 */
export class AiProxyException extends HttpException {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    status: HttpStatus,
    readonly data: Record<string, unknown> | null = null,
  ) {
    super({ code, message, data }, status);
    this.name = 'AiProxyException';
    this.userMessage = message;
  }

  /** 可安全返回给前端的固定中文文案。 */
  readonly userMessage: string;
}

/** 按业务码创建统一异常；默认文案和 HTTP 状态集中在这里，调用方只补充上下文。 */
export function createAiError(
  code: AiErrorCode,
  overrides: {
    message?: string;
    data?: Record<string, unknown> | null;
  } = {},
): AiProxyException {
  return new AiProxyException(
    code,
    overrides.message ?? AI_ERROR_MESSAGES[code],
    httpStatusForCode(code),
    overrides.data ?? null,
  );
}

/** 传输失败阶段；用于把超时、网络、中断和超限转换为稳定业务码。 */
export type AiTransportErrorKind =
  | 'CONNECT_TIMEOUT'
  | 'FIRST_BYTE_TIMEOUT'
  | 'IDLE_TIMEOUT'
  | 'TOTAL_TIMEOUT'
  | 'ABORTED'
  | 'NETWORK'
  | 'RESPONSE_TOO_LARGE'
  | 'STREAM_INTERRUPTED';

/**
 * 传输层错误。
 *
 * message 固定为内部文案；Node 错误码只保留在 code 字段，不拼接主机名、URL、Key 或上游正文，
 * 避免这些信息随后进入日志或错误响应。
 */
export class AiTransportError extends Error {
  constructor(
    readonly kind: AiTransportErrorKind,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'AiTransportError';
  }
}
