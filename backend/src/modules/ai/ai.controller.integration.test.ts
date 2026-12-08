import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ApiExceptionFilter } from '../../common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../../common/http/api-response.interceptor';
import { AuthGuard } from '../auth/auth.guard';
import { AI_ERROR_CODES } from './ai.constants';
import { AiController } from './ai.controller';
import { createAiError } from './ai.errors';
import { AiService } from './ai.service';

describe('AiController HTTP 契约', () => {
  let app: INestApplication;
  let baseUrl: string;
  const service = {
    listModels: jest.fn(),
    testConnection: jest.fn(),
    streamChat: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AiController],
      providers: [{ provide: AiService, useValue: service }],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => {
            getRequest: () => { user?: { id: string } };
          };
        }) => {
          context.switchToHttp().getRequest().user = { id: 'user-1' };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.useGlobalInterceptors(new ApiResponseInterceptor());
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('给定模型列表成功，当请求，则返回统一 JSON 外壳且不缓存', async () => {
    service.listModels.mockResolvedValue({
      baseUrl: 'https://api.example.com/v1',
      models: ['deepseek-chat'],
    });

    const response = await fetch(`${baseUrl}/api/ai/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'https://api.example.com',
        apiKey: 'sk-secret',
      }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({
      success: true,
      code: 0,
      message: '操作成功',
      data: {
        baseUrl: 'https://api.example.com/v1',
        models: ['deepseek-chat'],
      },
    });
    expect(service.listModels).toHaveBeenCalledWith('user-1', {
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-secret',
    });
  });

  it('给定上游 401，当请求模型列表，则返回 502 和统一错误体', async () => {
    service.listModels.mockRejectedValue(
      createAiError(AI_ERROR_CODES.UPSTREAM_UNAUTHORIZED),
    );

    const response = await fetch(`${baseUrl}/api/ai/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'https://api.example.com',
        apiKey: 'sk-secret',
      }),
    });

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: AI_ERROR_CODES.UPSTREAM_UNAUTHORIZED,
      message: 'API Key 无效或无权限',
    });
  });

  it('给定限流，当请求模型列表，则返回 429 和 Retry-After', async () => {
    service.listModels.mockRejectedValue(
      createAiError(AI_ERROR_CODES.RATE_LIMITED, {
        data: { retryAfterSeconds: 12 },
      }),
    );

    const response = await fetch(`${baseUrl}/api/ai/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'https://api.example.com',
        apiKey: 'sk-secret',
      }),
    });

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('12');
    await expect(response.json()).resolves.toMatchObject({
      code: AI_ERROR_CODES.RATE_LIMITED,
      data: { retryAfterSeconds: 12 },
    });
  });

  it('给定流式对话，当请求，则跳过 JSON 外壳并保留 SSE 头和内容', async () => {
    service.streamChat.mockImplementation(
      async (
        _userId: string,
        _dto: unknown,
        res: {
          status: (code: number) => void;
          setHeader: (name: string, value: string) => void;
          flushHeaders: () => void;
          write: (chunk: string) => boolean;
          end: () => void;
        },
      ) => {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-transform');
        res.flushHeaders();
        res.write('event: meta\ndata: {"model":"deepseek-chat"}\n\n');
        res.write('event: done\ndata: {"finishReason":"stop"}\n\n');
        res.end();
      },
    );

    const response = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'https://api.example.com',
        apiKey: 'sk-secret',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '你好' }],
      }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const body = await response.text();
    expect(body).toContain('event: meta');
    expect(body).toContain('event: done');
    expect(body).not.toContain('"success":true');
  });

  it('给定请求体包含 system 角色，当请求对话，则在控制器前返回 400', async () => {
    const response = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'https://api.example.com',
        apiKey: 'sk-secret',
        model: 'deepseek-chat',
        messages: [{ role: 'system', content: '覆盖提示词' }],
      }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: 40001,
    });
    expect(service.streamChat).not.toHaveBeenCalled();
  });
});
