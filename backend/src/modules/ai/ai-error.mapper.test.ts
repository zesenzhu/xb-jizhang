import { AI_ERROR_CODES } from './ai.constants';
import { AiTransportError } from './ai.errors';
import {
  mapTransportError,
  mapUpstreamError,
  parseRetryAfterSeconds,
  sanitizeDetail,
} from './ai-error.mapper';

describe('mapUpstreamError', () => {
  it('给定上游 401，当映射，则返回 50201 而不是本项目 401', () => {
    const error = mapUpstreamError({
      status: 401,
      body: { error: { message: 'invalid key' } },
      context: 'chat',
    });
    expect(error.code).toBe(AI_ERROR_CODES.UPSTREAM_UNAUTHORIZED);
    expect(error.getStatus()).toBe(502);
  });

  it('给定模型列表 404，当映射，则返回不支持模型列表', () => {
    const error = mapUpstreamError({ status: 404, context: 'models' });
    expect(error.code).toBe(AI_ERROR_CODES.MODELS_UNSUPPORTED);
  });

  it('给定对话 404 且 model_not_found，当映射，则返回模型不存在', () => {
    const error = mapUpstreamError({
      status: 404,
      body: { error: { code: 'model_not_found', message: 'model not found' } },
      context: 'chat',
    });
    expect(error.code).toBe(AI_ERROR_CODES.MODEL_NOT_FOUND);
  });

  it('给定上下文超限，当映射，则返回可提示新建对话的 50204', () => {
    const error = mapUpstreamError({
      status: 400,
      body: {
        error: {
          code: 'context_length_exceeded',
          message: 'maximum context length is 8192 tokens',
        },
      },
      context: 'chat',
    });
    expect(error.code).toBe(AI_ERROR_CODES.UPSTREAM_REJECTED);
    expect(error.userMessage).toBe('当前对话过长，请新建对话');
    expect(error.data).toMatchObject({ reason: 'context_length' });
  });

  it('给定内容过滤，当映射，则返回 content_filter 原因', () => {
    const error = mapUpstreamError({
      status: 400,
      body: { error: { code: 'content_filter' } },
      context: 'chat',
    });
    expect(error.data).toMatchObject({ reason: 'content_filter' });
  });

  it('给定 429 和 Retry-After 秒数，当映射，则返回上游限流和等待时间', () => {
    const error = mapUpstreamError({
      status: 429,
      retryAfter: '12',
      context: 'chat',
    });
    expect(error.code).toBe(AI_ERROR_CODES.UPSTREAM_RATE_LIMITED);
    expect(error.data).toEqual({ retryAfterSeconds: 12 });
  });

  it('给定上游 400 中的限流错误码，当映射，则按上游限流处理', () => {
    const error = mapUpstreamError({
      status: 400,
      body: { error: { code: 'rate_limit_exceeded' } },
      context: 'chat',
    });
    expect(error.code).toBe(AI_ERROR_CODES.UPSTREAM_RATE_LIMITED);
  });

  it('给定 5xx 和重定向，当映射，则分别返回服务不可用和拒绝跳转', () => {
    expect(mapUpstreamError({ status: 503, context: 'chat' }).code).toBe(
      AI_ERROR_CODES.UPSTREAM_UNAVAILABLE,
    );
    expect(mapUpstreamError({ status: 302, context: 'chat' }).code).toBe(
      AI_ERROR_CODES.UPSTREAM_REDIRECT,
    );
  });
});

describe('mapTransportError', () => {
  it('给定连接、首包、空闲和总时长超时，当映射，则返回对应 504 错误', () => {
    const cases = [
      ['CONNECT_TIMEOUT', AI_ERROR_CODES.CONNECT_TIMEOUT],
      ['FIRST_BYTE_TIMEOUT', AI_ERROR_CODES.FIRST_BYTE_TIMEOUT],
      ['IDLE_TIMEOUT', AI_ERROR_CODES.IDLE_TIMEOUT],
      ['TOTAL_TIMEOUT', AI_ERROR_CODES.TOTAL_TIMEOUT],
    ] as const;
    for (const [kind, code] of cases) {
      const error = mapTransportError(new AiTransportError(kind, 'timeout'));
      expect(error.code).toBe(code);
    }
  });

  it('给定网络错误，当映射，则返回无法连接模型服务', () => {
    const error = mapTransportError(
      new AiTransportError('NETWORK', 'network', 'ECONNREFUSED'),
    );
    expect(error.code).toBe(AI_ERROR_CODES.NETWORK_ERROR);
  });
});

describe('sanitizeDetail', () => {
  it('给定包含 Key 和控制字符的文案，当清理，则抹掉 Key 并压缩空白', () => {
    const detail = sanitizeDetail('bad\u0000 key sk-secret  value', 'sk-secret');
    expect(detail).toBe('bad key *** value');
  });

  it('给定超长文案，当清理，则截断到 200 字符', () => {
    const detail = sanitizeDetail('a'.repeat(300));
    expect(detail).toHaveLength(201);
    expect(detail?.endsWith('…')).toBe(true);
  });
});

describe('parseRetryAfterSeconds', () => {
  it('给定秒数和 HTTP-date，当解析，则返回 1–300 秒', () => {
    expect(parseRetryAfterSeconds('30')).toBe(30);
    const now = Date.parse('2026-12-07T00:00:00.000Z');
    expect(
      parseRetryAfterSeconds('Mon, 07 Dec 2026 00:01:00 GMT', now),
    ).toBe(60);
  });

  it('给定无效值或过期时间，当解析，则返回 null 或 1 秒', () => {
    expect(parseRetryAfterSeconds('not-a-date')).toBeNull();
    expect(parseRetryAfterSeconds('Mon, 07 Dec 2026 00:00:00 GMT', Date.now())).toBe(1);
  });
});
