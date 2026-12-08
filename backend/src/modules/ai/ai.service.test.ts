import { Logger } from '@nestjs/common';
import type { Response } from 'express';
import { AiConfig } from './ai.config';
import { AI_ERROR_CODES } from './ai.constants';
import { AiProxyException } from './ai.errors';
import { AiRateLimitService } from './ai-rate-limit.service';
import { AiService } from './ai.service';
import { AiSseWriter } from './ai-sse.writer';
import { AiLedgerContextService } from './ai-ledger-context.service';
import { AiToolChatService } from './ai-tool-chat.service';
import type { AiChatInput, AiResolvedTarget } from './ai.types';
import {
  AiUpstreamClient,
  type AiUpstreamResponse,
} from './ai-upstream.client';
import { AiUrlPolicy } from './ai-url.policy';

const target: AiResolvedTarget = {
  baseUrl: 'https://api.example.com/v1',
  protocol: 'https:',
  hostname: 'api.example.com',
  port: 443,
  pathPrefix: '/v1',
  addresses: [{ address: '8.8.8.8', family: 4 }],
};

function configWith(): AiConfig {
  return {
    enabled: true,
    allowInsecureLocalhost: false,
    connectTimeoutMs: 1_000,
    firstByteTimeoutMs: 1_000,
    idleTimeoutMs: 1_000,
    totalTimeoutMs: 10_000,
    testTimeoutMs: 5_000,
    modelsMaxBytes: 1024,
    testMaxBytes: 1024,
    chatMaxBytes: 1024,
    sseEventMaxBytes: 1024,
    heartbeatMs: 1_000,
    rateLimit: {
      chatPerMinute: 20,
      modelsPerMinute: 30,
      testPerMinute: 20,
    },
  } as unknown as AiConfig;
}

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): AiUpstreamResponse {
  const buffer = Buffer.from(
    typeof body === 'string' ? body : JSON.stringify(body),
  );
  return {
    statusCode: status,
    headers,
    readAll: async () => buffer,
    chunks: () => (async function* () {
      yield buffer;
    })(),
    abort: jest.fn(),
  };
}

function streamResponse(
  chunks: string[],
  headers: Record<string, string> = {
    'content-type': 'text/event-stream',
  },
): AiUpstreamResponse {
  return {
    statusCode: 200,
    headers,
    readAll: async () => Buffer.alloc(0),
    chunks: () => (async function* () {
      for (const chunk of chunks) yield Buffer.from(chunk);
    })(),
    abort: jest.fn(),
  };
}

interface FakeResponse {
  writableEnded: boolean;
  destroyed: boolean;
  headersSent: boolean;
  chunks: string[];
  status: jest.Mock;
  setHeader: jest.Mock;
  flushHeaders: jest.Mock;
  write: jest.Mock;
  end: jest.Mock;
  on: jest.Mock;
  off: jest.Mock;
  once: jest.Mock;
}

function createResponse(): FakeResponse {
  const listeners = new Map<string, Array<() => void>>();
  const chunks: string[] = [];
  const res: FakeResponse = {
    writableEnded: false,
    destroyed: false,
    headersSent: false,
    chunks,
    status: jest.fn(),
    setHeader: jest.fn(),
    flushHeaders: jest.fn(() => {
      res.headersSent = true;
    }),
    write: jest.fn((chunk: string) => {
      chunks.push(chunk);
      res.headersSent = true;
      return true;
    }),
    end: jest.fn(() => {
      res.writableEnded = true;
    }),
    on: jest.fn((event: string, listener: () => void) => {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return res;
    }),
    off: jest.fn((event: string, listener: () => void) => {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((item) => item !== listener),
      );
      return res;
    }),
    once: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
}

function createService(configOverrides: Partial<AiConfig> = {}) {
  const config = { ...configWith(), ...configOverrides } as AiConfig;
  const urlPolicy = {
    resolve: jest.fn().mockResolvedValue(target),
  } as unknown as AiUrlPolicy;
  const upstream = { open: jest.fn() } as unknown as AiUpstreamClient;
  const rateLimit = { consume: jest.fn() } as unknown as AiRateLimitService;
  const ledgerContext = { load: jest.fn() } as unknown as AiLedgerContextService;
  const toolChat = { stream: jest.fn() } as unknown as AiToolChatService;
  const service = new AiService(
    config,
    urlPolicy,
    upstream,
    rateLimit,
    new AiSseWriter(),
    ledgerContext,
    toolChat,
  );
  return { service, urlPolicy, upstream, rateLimit, config, ledgerContext, toolChat };
}

const baseChat: AiChatInput = {
  baseUrl: 'https://api.example.com',
  apiKey: 'sk-secret',
  model: 'deepseek-chat',
  messages: [{ role: 'user', content: '你好' }],
};

describe('AiService 开关', () => {
  it('给定转发关闭，当获取模型，则不请求上游并返回 50301', async () => {
    const { service, upstream } = createService({ enabled: false });

    await expect(
      service.listModels('user-1', {
        baseUrl: 'https://api.example.com',
        apiKey: 'sk-secret',
      }),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.DISABLED });
    expect(upstream.open).not.toHaveBeenCalled();
  });
});

describe('AiService 日志边界', () => {
  it('给定成功和失败请求，当记录日志，则日志不包含 Key、地址或消息正文', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const { service, upstream } = createService();

    (upstream.open as jest.Mock).mockResolvedValue(
      jsonResponse(200, { data: [{ id: 'model-a' }] }),
    );
    await service.listModels('user-1', {
      baseUrl: 'https://secret.example.com',
      apiKey: 'sk-secret',
    });

    (upstream.open as jest.Mock).mockResolvedValue(
      jsonResponse(401, { error: { message: 'bad sk-secret' } }),
    );
    await expect(
      service.listModels('user-1', {
        baseUrl: 'https://secret.example.com',
        apiKey: 'sk-secret',
      }),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.UPSTREAM_UNAUTHORIZED });

    const output = logSpy.mock.calls.flat().join(' ');
    expect(output).not.toContain('sk-secret');
    expect(output).not.toContain('secret.example.com');
    expect(output).not.toContain('model-a');
    logSpy.mockRestore();
  });
});

describe('AiService.listModels', () => {
  it('给定上游返回重复和空模型，当获取，则去空去重并返回归一化地址', async () => {
    const { service, upstream, rateLimit } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(
      jsonResponse(200, {
        data: [{ id: 'a' }, { id: 'a' }, { id: '' }, { id: 'b' }],
      }),
    );

    await expect(
      service.listModels('user-1', {
        baseUrl: ' https://api.example.com ',
        apiKey: ' sk-secret ',
      }),
    ).resolves.toEqual({
      baseUrl: 'https://api.example.com/v1',
      models: ['a', 'b'],
    });
    expect(rateLimit.consume).toHaveBeenCalledWith('user-1', 'models');
    expect(upstream.open).toHaveBeenCalledWith(
      target,
      expect.objectContaining({
        method: 'GET',
        path: '/v1/models',
        headers: expect.objectContaining({
          authorization: 'Bearer sk-secret',
          'accept-encoding': 'identity',
        }),
      }),
    );
  });

  it('给定上游 401，当获取，则返回 Key 无效而不是登录失效', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(
      jsonResponse(401, { error: { message: 'invalid key' } }),
    );

    await expect(
      service.listModels('user-1', {
        baseUrl: 'https://api.example.com',
        apiKey: 'sk-secret',
      }),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.UPSTREAM_UNAUTHORIZED });
  });

  it('给定上游 200 但不是 JSON，当获取，则返回无法解析', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(jsonResponse(200, 'oops'));

    await expect(
      service.listModels('user-1', {
        baseUrl: 'https://api.example.com',
        apiKey: 'sk-secret',
      }),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.UPSTREAM_INVALID_RESPONSE });
  });
});

describe('AiService.testConnection', () => {
  const input = {
    baseUrl: 'https://api.example.com',
    apiKey: 'sk-secret',
    model: 'deepseek-chat',
  };

  it('给定模型列表包含所选模型，当测试，则直接通过且不再发对话请求', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(
      jsonResponse(200, { data: [{ id: 'deepseek-chat' }] }),
    );

    await expect(service.testConnection('user-1', input)).resolves.toMatchObject({
      ok: true,
      model: 'deepseek-chat',
      checkedBy: 'models',
    });
    expect(upstream.open).toHaveBeenCalledTimes(1);
  });

  it('给定模型列表 404，当测试，则改发最小对话请求并通过', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock)
      .mockResolvedValueOnce(jsonResponse(404, { error: { message: 'not found' } }))
      .mockResolvedValueOnce(jsonResponse(200, { choices: [{ message: {} }] }));

    await expect(service.testConnection('user-1', input)).resolves.toMatchObject({
      ok: true,
      checkedBy: 'chat',
    });
    expect(upstream.open).toHaveBeenCalledTimes(2);
    expect(upstream.open).toHaveBeenLastCalledWith(
      target,
      expect.objectContaining({
        method: 'POST',
        path: '/v1/chat/completions',
        body: expect.stringContaining('"max_tokens":1'),
      }),
    );
  });

  it('给定模型列表不包含所选模型，当测试，则返回模型不存在', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(
      jsonResponse(200, { data: [{ id: 'other-model' }] }),
    );

    await expect(service.testConnection('user-1', input)).rejects.toMatchObject({
      code: AI_ERROR_CODES.MODEL_NOT_FOUND,
    });
  });

  it('给定最小对话没有 choices，当测试，则返回空响应', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock)
      .mockResolvedValueOnce(jsonResponse(200, { data: [] }))
      .mockResolvedValueOnce(jsonResponse(200, { choices: [] }));

    await expect(service.testConnection('user-1', input)).rejects.toMatchObject({
      code: AI_ERROR_CODES.EMPTY_RESPONSE,
    });
  });
});

describe('AiService 数据模式', () => {
  const ledger = {
    id: '7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab',
    name: '家庭账本',
    currency: 'CNY',
    timezone: 'Asia/Shanghai',
    role: 'OWNER' as const,
    today: '2026-12-08',
    currentMonth: { fromDate: '2026-12-01', toDate: '2026-12-31' },
  };

  it('给定 dataAccess 和 ledgerId，当对话，则加载账本并交给工具循环', async () => {
    const { service, ledgerContext, toolChat } = createService();
    (ledgerContext.load as jest.Mock).mockResolvedValue(ledger);
    (toolChat.stream as jest.Mock).mockResolvedValue(undefined);
    const res = createResponse();

    await service.streamChat(
      'user-1',
      { ...baseChat, dataAccess: true, ledgerId: ledger.id, includeNotes: true },
      res as unknown as Response,
    );

    expect(ledgerContext.load).toHaveBeenCalledWith('user-1', ledger.id);
    expect(toolChat.stream).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ dataAccess: true, ledgerId: ledger.id }),
      target,
      'sk-secret',
      'deepseek-chat',
      ledger,
      res as unknown as Response,
    );
  });

  it('给定 dataAccess 但缺少 ledgerId，当对话，则在请求上游前拒绝', async () => {
    const { service, upstream, toolChat } = createService();
    const res = createResponse();

    await expect(
      service.streamChat(
        'user-1',
        { ...baseChat, dataAccess: true },
        res as unknown as Response,
      ),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.INVALID_LEDGER_MODE });
    expect(upstream.open).not.toHaveBeenCalled();
    expect(toolChat.stream).not.toHaveBeenCalled();
  });

  it('给定 ledgerId 但未开启 dataAccess，当对话，则拒绝并保持通用模式', async () => {
    const { service, upstream } = createService();
    const res = createResponse();

    await expect(
      service.streamChat(
        'user-1',
        { ...baseChat, ledgerId: ledger.id },
        res as unknown as Response,
      ),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.INVALID_LEDGER_MODE });
    expect(upstream.open).not.toHaveBeenCalled();
  });

  it('给定 includeNotes 但未开启 dataAccess，当对话，则拒绝', async () => {
    const { service } = createService();
    const res = createResponse();

    await expect(
      service.streamChat(
        'user-1',
        { ...baseChat, includeNotes: true },
        res as unknown as Response,
      ),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.INVALID_LEDGER_MODE });
  });
});

describe('AiService.streamChat', () => {
  it('给定上游正常流式返回，当对话，则写 meta、delta、done 且不泄露 Key', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(
      streamResponse([
        'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const res = createResponse();

    await service.streamChat('user-1', baseChat, res as unknown as Response);

    const output = res.chunks.join('');
    expect(output).toContain('event: meta');
    expect(output).toContain('event: delta');
    expect(output).toContain('"content":"你"');
    expect(output).toContain('event: done');
    expect(output).toContain('"finishReason":"stop"');
    expect(output).not.toContain('sk-secret');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'text/event-stream; charset=utf-8',
    );
  });

  it('给定上游 401，当对话，则在写 SSE 前返回 JSON 错误码', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(
      jsonResponse(401, { error: { message: 'invalid key' } }),
    );
    const res = createResponse();

    await expect(
      service.streamChat('user-1', baseChat, res as unknown as Response),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.UPSTREAM_UNAUTHORIZED });
    expect(res.write).not.toHaveBeenCalled();
    expect(res.headersSent).toBe(false);
  });

  it('给定上游返回内容过滤，当对话，则写 error 事件且不写 done', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(
      streamResponse([
        'data: {"choices":[{"delta":{},"finish_reason":"content_filter"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const res = createResponse();

    await service.streamChat('user-1', baseChat, res as unknown as Response);
    const output = res.chunks.join('');
    expect(output).toContain('event: error');
    expect(output).toContain('"reason":"content_filter"');
    expect(output).not.toContain('event: done');
  });

  it('给定上游流为空，当对话，则写空响应错误事件', async () => {
    const { service, upstream } = createService();
    (upstream.open as jest.Mock).mockResolvedValue(streamResponse([]));
    const res = createResponse();

    await service.streamChat('user-1', baseChat, res as unknown as Response);
    expect(res.chunks.join('')).toContain('"code":50207');
  });

  it('给定最后一条不是用户消息，当对话，则不请求上游', async () => {
    const { service, upstream } = createService();
    const res = createResponse();
    const input: AiChatInput = {
      ...baseChat,
      messages: [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '你好' },
      ],
    };

    await expect(
      service.streamChat('user-1', input, res as unknown as Response),
    ).rejects.toMatchObject({ code: AI_ERROR_CODES.INVALID_MESSAGES });
    expect(upstream.open).not.toHaveBeenCalled();
  });

  it('给定消息总长度超过硬上限，当对话，则拒绝', async () => {
    const { service } = createService();
    const res = createResponse();
    const input: AiChatInput = {
      ...baseChat,
      messages: [
        { role: 'user', content: 'a'.repeat(8000) },
        { role: 'user', content: 'b'.repeat(8000) },
        { role: 'user', content: 'c' },
      ],
    };

    await expect(
      service.streamChat('user-1', input, res as unknown as Response),
    ).rejects.toBeInstanceOf(AiProxyException);
  });
});
