import { NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { AiConfig } from './ai.config';
import { AiLedgerContextService } from './ai-ledger-context.service';
import { AiRateLimitService } from './ai-rate-limit.service';
import { AiSseWriter } from './ai-sse.writer';
import { AiToolChatService } from './ai-tool-chat.service';
import { AiToolsService } from './ai-tools.service';
import type { AiCitation, AiLedgerContext } from './ai.types';
import {
  AiUpstreamClient,
  type AiUpstreamResponse,
} from './ai-upstream.client';

function config(): AiConfig {
  return {
    enabled: true,
    connectTimeoutMs: 15_000,
    firstByteTimeoutMs: 60_000,
    idleTimeoutMs: 60_000,
    totalTimeoutMs: 600_000,
    heartbeatMs: 15_000,
    chatMaxBytes: 4_194_304,
    sseEventMaxBytes: 1_048_576,
    toolMaxCalls: 6,
    toolMaxRounds: 3,
    toolMaxCitations: 10,
    toolMaxResultBytes: 32_768,
    toolTimeoutMs: 8_000,
    rateLimit: {
      chatPerMinute: 20,
      modelsPerMinute: 30,
      testPerMinute: 20,
      toolCallsPerMinute: 60,
    },
  } as unknown as AiConfig;
}

const ledger: AiLedgerContext = {
  id: 'ledger-1',
  name: '家庭账本',
  currency: 'CNY',
  timezone: 'Asia/Shanghai',
  role: 'OWNER',
  today: '2026-12-08',
  currentMonth: { fromDate: '2026-12-01', toDate: '2026-12-31' },
};

const target = {
  baseUrl: 'https://api.example.com/v1',
  protocol: 'https:' as const,
  hostname: 'api.example.com',
  port: 443,
  pathPrefix: '/v1',
  addresses: [{ address: '8.8.8.8', family: 4 as const }],
};

const citation: AiCitation = {
  id: 'cite_1',
  label: '2026-12-01 至 2026-12-08 支出统计',
  ledgerId: 'ledger-1',
  target: 'transactions',
  filters: {
    startAt: '2026-11-30T16:00:00.000Z',
    endAt: '2026-12-08T16:00:00.000Z',
    type: 'EXPENSE',
    categoryId: null,
    categoryRootId: null,
    uncategorized: null,
    accountId: null,
    payerId: null,
    keyword: null,
  },
  transactionId: null,
};

function response(chunks: string[]): AiUpstreamResponse {
  return {
    statusCode: 200,
    headers: { 'content-type': 'text/event-stream' },
    readAll: async () => Buffer.alloc(0),
    chunks: () => (async function* () {
      for (const chunk of chunks) yield Buffer.from(chunk);
    })(),
    abort: jest.fn(),
  };
}

interface FakeResponse extends Response {
  chunks: string[];
}

function createResponse(): FakeResponse {
  const chunks: string[] = [];
  const res = {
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
    on: jest.fn(),
    off: jest.fn(),
    once: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res as unknown as FakeResponse;
}

function setup() {
  const upstream = { open: jest.fn() } as unknown as AiUpstreamClient;
  const tools = {
    getDefinitions: jest.fn().mockReturnValue([]),
    execute: jest.fn(),
  } as unknown as AiToolsService;
  const rateLimit = { consume: jest.fn() } as unknown as AiRateLimitService;
  const ledgerContext = {
    buildSystemPrompt: jest.fn().mockReturnValue('系统提示词'),
  } as unknown as AiLedgerContextService;
  const service = new AiToolChatService(
    config(),
    upstream,
    tools,
    rateLimit,
    ledgerContext,
    new AiSseWriter(),
  );
  return { service, upstream, tools, rateLimit, ledgerContext };
}

const baseDto = {
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'sk-secret',
  model: 'deepseek-chat',
  messages: [{ role: 'user' as const, content: '这个月花了多少？' }],
  dataAccess: true,
  ledgerId: 'ledger-1',
  includeNotes: false,
};

const toolCallChunks = [
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_statistics_overview","arguments":"{\\"range\\":\\"current_month\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
  'data: [DONE]\n\n',
];

const answerChunks = [
  'data: {"choices":[{"delta":{"content":"本月支出 1234.50 元"},"finish_reason":"stop"}]}\n\n',
  'data: [DONE]\n\n',
];

describe('AiToolChatService', () => {
  it('给定模型先调用工具再回答，当流式执行，则写工具进度、回填结果和引用', async () => {
    const { service, upstream, tools } = setup();
    (upstream.open as jest.Mock)
      .mockResolvedValueOnce(response(toolCallChunks))
      .mockResolvedValueOnce(response(answerChunks));
    (tools.execute as jest.Mock).mockResolvedValue({
      envelope: {
        ok: true,
        truncated: false,
        data: { totalExpenseYuan: '1234.50' },
      },
      citations: [citation],
      label: '正在查询收支统计…',
      doneLabel: '已查询收支统计',
    });
    const res = createResponse();

    await service.stream(
      'user-1',
      baseDto,
      target,
      'sk-secret',
      'deepseek-chat',
      ledger,
      res as unknown as Response,
    );

    const output = res.chunks.join('');
    expect(output).toContain('event: meta');
    expect(output).toContain('"dataMode":true');
    expect(output).toContain('event: tool');
    expect(output).toContain('已查询收支统计');
    expect(output).toContain('event: delta');
    expect(output).toContain('event: done');
    expect(output).toContain('"citations"');
    expect(tools.execute).toHaveBeenCalledWith(
      'get_statistics_overview',
      { range: 'current_month' },
      expect.objectContaining({ ledger, userId: 'user-1' }),
    );
    expect(upstream.open).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(
      (upstream.open as jest.Mock).mock.calls[1][1].body as string,
    ) as { messages: Array<Record<string, unknown>> };
    expect(secondBody.messages).toContainEqual(
      expect.objectContaining({
        role: 'tool',
        tool_call_id: 'call_1',
      }),
    );
  });

  it('给定模型编造未知工具，当执行，则回填结构化错误并继续生成', async () => {
    const { service, upstream, tools } = setup();
    const unknownCall = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"bad","type":"function","function":{"name":"delete_ledger","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ];
    (upstream.open as jest.Mock)
      .mockResolvedValueOnce(response(unknownCall))
      .mockResolvedValueOnce(response(answerChunks));
    const res = createResponse();

    await service.stream(
      'user-1',
      baseDto,
      target,
      'sk-secret',
      'deepseek-chat',
      ledger,
      res as unknown as Response,
    );

    const secondBody = JSON.parse(
      (upstream.open as jest.Mock).mock.calls[1][1].body as string,
    ) as { messages: Array<Record<string, unknown>> };
    expect(secondBody.messages).toContainEqual(
      expect.objectContaining({
        role: 'tool',
        content: expect.stringContaining('UNKNOWN_TOOL'),
      }),
    );
    expect(tools.execute).not.toHaveBeenCalled();
    expect(res.chunks.join('')).toContain('event: done');
  });

  it('给定工具执行时失去账本权限，当执行，则终止并返回 40311', async () => {
    const { service, upstream, tools } = setup();
    (upstream.open as jest.Mock).mockResolvedValue(response(toolCallChunks));
    (tools.execute as jest.Mock).mockRejectedValue(new NotFoundException());
    const res = createResponse();

    await service.stream(
      'user-1',
      baseDto,
      target,
      'sk-secret',
      'deepseek-chat',
      ledger,
      res as unknown as Response,
    );

    expect(res.chunks.join('')).toContain('"code":40311');
  });

  it('给定工具轮次超限，当继续调用工具，则终止并返回 40084', async () => {
    const { service, upstream, tools } = setup();
    (upstream.open as jest.Mock).mockResolvedValue(response(toolCallChunks));
    (tools.execute as jest.Mock).mockResolvedValue({
      envelope: { ok: true, truncated: false, data: {} },
      citations: [],
      label: '正在查询收支统计…',
      doneLabel: '已查询收支统计',
    });
    const res = createResponse();

    await service.stream(
      'user-1',
      baseDto,
      target,
      'sk-secret',
      'deepseek-chat',
      ledger,
      res as unknown as Response,
    );

    expect(res.chunks.join('')).toContain('"code":40084');
    expect(upstream.open).toHaveBeenCalledTimes(4);
  });
});
