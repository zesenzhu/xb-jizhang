import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

interface ExceptionResponseBody {
  code?: number;
  message?: string | string[];
  data?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getErrorCode(status: number): number {
  const codes: Record<number, number> = {
    [HttpStatus.BAD_REQUEST]: 40001,
    [HttpStatus.UNAUTHORIZED]: 40101,
    [HttpStatus.FORBIDDEN]: 40301,
    [HttpStatus.NOT_FOUND]: 40401,
    [HttpStatus.CONFLICT]: 40901,
    [HttpStatus.PAYLOAD_TOO_LARGE]: 41301,
    [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 41501,
    [HttpStatus.TOO_MANY_REQUESTS]: 42901,
    [HttpStatus.SERVICE_UNAVAILABLE]: 50341,
  };
  return codes[status] ?? 50001;
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const isHttpException = exception instanceof HttpException;
    const status = isHttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logServerError(exception, request);
    }

    const rawBody = isHttpException ? exception.getResponse() : null;
    const body: ExceptionResponseBody = isRecord(rawBody) ? rawBody : {};
    const messageValue = body.message;
    const message = Array.isArray(messageValue)
      ? '请求参数校验失败'
      : messageValue ?? (typeof rawBody === 'string' ? rawBody : '服务器内部错误');
    const data = Array.isArray(messageValue)
      ? { details: messageValue }
      : body.data ?? null;

    response.status(status).json({
      success: false,
      code: body.code ?? getErrorCode(status),
      message,
      data,
    });
  }

  /** 仅记录错误类型、错误码和路由；不写入异常消息或请求内容，避免日志泄露凭证与用户数据。 */
  private logServerError(exception: unknown, request: Request): void {
    const candidate =
      typeof exception === 'object' && exception !== null
        ? (exception as { name?: unknown; code?: unknown; stack?: unknown })
        : undefined;
    const name = typeof candidate?.name === 'string' ? candidate.name : 'UnknownError';
    const code =
      typeof candidate?.code === 'string' || typeof candidate?.code === 'number'
        ? ` code=${candidate.code}`
        : '';
    const route = request.path || request.url || 'unknown route';
    const trace =
      typeof candidate?.stack === 'string'
        ? candidate.stack.split('\n').slice(1).join('\n')
        : undefined;

    this.logger.error(`服务器异常 ${request.method ?? 'UNKNOWN'} ${route}: ${name}${code}`, trace);
  }
}
