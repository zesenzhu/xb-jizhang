import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ApiExceptionFilter } from '../../common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../../common/http/api-response.interceptor';
import { AuthGuard } from '../auth/auth.guard';
import { AiConfig } from './ai.config';
import { AiController } from './ai.controller';
import { AiRateLimitService } from './ai-rate-limit.service';
import { AiService } from './ai.service';
import { AiUpstreamClient } from './ai-upstream.client';
import { AiSseWriter } from './ai-sse.writer';
import { AiLedgerContextService } from './ai-ledger-context.service';
import { AiToolChatService } from './ai-tool-chat.service';
import { AiUrlPolicy } from './ai-url.policy';

describe('AI 接口真实 HTTP 链路（本地 mock 模型服务）', () => {
  let app: INestApplication;
  let baseUrl: string;
  let mockServer: http.Server;
  let mockPort: number;

  beforeAll(async () => {
    mockServer = http.createServer((request, response) => {
      if (request.method === 'GET' && request.url === '/v1/models') {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
        return;
      }
      if (request.method === 'POST' && request.url === '/v1/chat/completions') {
        request.resume();
        request.on('end', () => {
          response.writeHead(200, { 'content-type': 'text/event-stream' });
          response.write(
            'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
          );
          response.write(
            'data: {"choices":[{"delta":{"content":"！"},"finish_reason":"stop"}]}\n\n',
          );
          response.end('data: [DONE]\n\n');
        });
        return;
      }
      response.statusCode = 404;
      response.end();
    });
    await new Promise<void>((resolve) => {
      mockServer.listen(0, '127.0.0.1', resolve);
    });
    mockPort = (mockServer.address() as AddressInfo).port;

    const values: Record<string, string> = {
      NODE_ENV: 'test',
      AI_ALLOW_INSECURE_LOCALHOST: 'true',
      AI_PROXY_ENABLED: 'true',
    };
    const configService = {
      get: (key: string) => values[key],
    } as unknown as ConfigService;

    const moduleRef = await Test.createTestingModule({
      controllers: [AiController],
      providers: [
        AiService,
        AiConfig,
        AiUrlPolicy,
        AiUpstreamClient,
        AiRateLimitService,
        AiSseWriter,
        { provide: AiLedgerContextService, useValue: { load: jest.fn() } },
        { provide: AiToolChatService, useValue: { stream: jest.fn() } },
        { provide: ConfigService, useValue: configService },
      ],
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
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  });

  it('给定本机 mock 服务，当获取模型，则返回网络地址和模型列表', async () => {
    const response = await fetch(`${baseUrl}/api/ai/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: `http://127.0.0.1:${mockPort}`,
        apiKey: 'sk-test',
      }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      code: 0,
      data: {
        baseUrl: `http://127.0.0.1:${mockPort}/v1`,
        models: ['mock-model'],
      },
    });
  });

  it('给定本机 mock 服务，当测试连接，则通过模型列表确认', async () => {
    const response = await fetch(`${baseUrl}/api/ai/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: `http://127.0.0.1:${mockPort}`,
        apiKey: 'sk-test',
        model: 'mock-model',
      }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { ok: true, checkedBy: 'models', model: 'mock-model' },
    });
  });

  it('给定本机 mock 服务，当对话，则返回原始 SSE 并流式结束', async () => {
    const response = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: `http://127.0.0.1:${mockPort}`,
        apiKey: 'sk-test',
        model: 'mock-model',
        messages: [{ role: 'user', content: '你好' }],
      }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const body = await response.text();
    expect(body).toContain('event: meta');
    expect(body).toContain('event: delta');
    expect(body).toContain('"content":"你好"');
    expect(body).toContain('event: done');
    expect(body).toContain('"finishReason":"stop"');
    expect(body).not.toContain('sk-test');
    expect(body).not.toContain('"success":true');
  });

  it('给定内网地址，当获取模型，则在访问上游前拒绝', async () => {
    const response = await fetch(`${baseUrl}/api/ai/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'http://10.0.0.1:8080',
        apiKey: 'sk-test',
      }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: 40072,
    });
  });
});
