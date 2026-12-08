// 契约测试：三个 AI 接口的请求形状、SSE 分片、401 刷新、超时/停止/空响应。

import assert from 'node:assert/strict';
import type { AxiosAdapter } from 'axios';
import {
  AiAbortError,
  AiStreamError,
  fetchAiModels,
  streamAiChat,
  testAiConnection,
} from '../src/lib/api/ai-api';
import { ApiRequestError } from '../src/lib/api/errors';
import { userClient } from '../src/lib/api/user-client';

function successResponse(config: Parameters<AxiosAdapter>[0], data: unknown) {
  return Promise.resolve({
    data: { success: true, code: 0, message: '操作成功', data },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  });
}

void (async () => {
  const originalAdapter = userClient.defaults.adapter;
  const requests: Array<{ method?: string; url?: string; data?: unknown }> = [];
  let refreshRequests = 0;

  userClient.defaults.adapter = async (config) => {
    requests.push({ method: config.method, url: config.url, data: config.data });
    if (config.url === '/ai/models') {
      return successResponse(config, {
        baseUrl: 'https://api.example.com/v1',
        models: ['deepseek-chat', 'deepseek-reasoner'],
      });
    }
    if (config.url === '/ai/test') {
      return successResponse(config, {
        ok: true,
        baseUrl: 'https://api.example.com/v1',
        model: 'deepseek-chat',
        checkedBy: 'models',
      });
    }
    if (config.url === '/auth/refresh') {
      refreshRequests += 1;
      return successResponse(config, null);
    }
    throw new Error(`unexpected request: ${config.url}`);
  };

  // 模型列表：POST + 请求体，响应映射为字符串数组。
  const models = await fetchAiModels({
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-test',
  });
  assert.deepEqual(models, {
    baseUrl: 'https://api.example.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  });
  assert.equal(requests[0]?.method, 'post');
  assert.equal(requests[0]?.url, '/ai/models');
  assert.deepEqual(JSON.parse(String(requests[0]?.data)), {
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-test',
  });

  // 测试连接：独立的 /ai/test 接口，不自行拼最小对话。
  const tested = await testAiConnection({
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-test',
    model: 'deepseek-chat',
  });
  assert.equal(tested.checkedBy, 'models');
  assert.equal(requests[1]?.url, '/ai/test');

  const encoder = new TextEncoder();
  function sseResponse(chunks: readonly string[], status = 200): Response {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(stream, {
      status,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  }

  // 流式成功：任意分片边界 + meta/delta/done；请求体只包含契约字段。
  {
    let capturedInit: RequestInit | undefined;
    let capturedInput: string | undefined;
    const calls: string[] = [];
    const originalBase = process.env.NEXT_PUBLIC_API_URL;
    // 本地开发必须打到配置的后端地址，而不是相对路径落到 Next 8090。
    process.env.NEXT_PUBLIC_API_URL = 'http://localhost:8091/api';
    await streamAiChat(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '你好' }],
      },
      {
        fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          capturedInput = String(input);
          capturedInit = init;
          return sseResponse([
            'event: meta\ndata: {"model":"deepseek-chat"}\n\nevent: del',
            'ta\ndata: {"content":"你"}\n\n',
            'event: delta\ndata: {"content":"好"}\n\nevent: done\ndata: {"finishReason":"stop"}\n\n',
          ]);
        }) as typeof fetch,
        onMeta: (meta) => calls.push(`meta:${meta.model}`),
        onDelta: (content) => calls.push(`delta:${content}`),
        onDone: (event) => calls.push(`done:${event.finishReason}`),
      },
    );
    assert.deepEqual(calls, [
      'meta:deepseek-chat',
      'delta:你',
      'delta:好',
      'done:stop',
    ]);
    assert.equal(capturedInput, 'http://localhost:8091/api/ai/chat');
    if (originalBase === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = originalBase;
    assert.equal(capturedInit?.method, 'POST');
    assert.equal(capturedInit?.credentials, 'include');
    const headers = new Headers(capturedInit?.headers);
    assert.equal(headers.get('Accept'), 'text/event-stream');
    assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: '你好' }],
    });
  }

  // 账本数据模式：请求体必须同时携带 dataAccess/ledgerId/includeNotes。
  {
    let capturedInit: RequestInit | undefined;
    await streamAiChat(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '这个月花了多少？' }],
        dataAccess: true,
        ledgerId: '7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab',
        includeNotes: true,
      },
      {
        fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
          capturedInit = init;
          return sseResponse(['event: done\ndata: {"finishReason":"stop"}\n\n']);
        }) as typeof fetch,
      },
    );
    const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
    assert.equal(body.dataAccess, true);
    assert.equal(body.ledgerId, '7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab');
    assert.equal(body.includeNotes, true);
  }

  // 流开始前的 JSON 错误按业务码抛出，不能当成空响应。
  {
    await assert.rejects(
      streamAiChat(
        {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-bad',
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: '你好' }],
        },
        {
          fetchImpl: (async () =>
            new Response(
              JSON.stringify({
                success: false,
                code: 50201,
                message: 'API Key 无效或无权限',
                data: null,
              }),
              { status: 502, headers: { 'Content-Type': 'application/json' } },
            )) as typeof fetch,
        },
      ),
      (error: unknown) => error instanceof ApiRequestError && error.code === 50201,
    );
  }

  // 默认刷新：不注入 refreshSession 时也必须走 userClient 的 /auth/refresh 再重试成功。
  {
    refreshRequests = 0;
    let fetchCount = 0;
    const calls: string[] = [];
    await streamAiChat(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '你好' }],
      },
      {
        fetchImpl: (async () => {
          fetchCount += 1;
          if (fetchCount === 1) {
            return new Response(
              JSON.stringify({ success: false, code: 40101, message: '登录状态已失效', data: null }),
              { status: 401, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return sseResponse(['event: done\ndata: {"finishReason":"stop"}\n\n']);
        }) as typeof fetch,
        onDone: (event) => calls.push(`done:${event.finishReason}`),
      },
    );
    assert.equal(refreshRequests, 1);
    assert.equal(fetchCount, 2);
    assert.deepEqual(calls, ['done:stop']);
  }

  // 登录态 401：刷新一次后重试；上游 Key 401 已由后端映射为 50201，不会走这里。
  {
    let refreshCount = 0;
    let fetchCount = 0;
    const calls: string[] = [];
    await streamAiChat(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '你好' }],
      },
      {
        fetchImpl: (async () => {
          fetchCount += 1;
          if (fetchCount === 1) {
            return new Response(
              JSON.stringify({ success: false, code: 40101, message: '登录状态已失效', data: null }),
              { status: 401, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return sseResponse(['event: done\ndata: {"finishReason":"stop"}\n\n']);
        }) as typeof fetch,
        refreshSession: async () => {
          refreshCount += 1;
        },
        onDone: (event) => calls.push(`done:${event.finishReason}`),
      },
    );
    assert.equal(refreshCount, 1);
    assert.equal(fetchCount, 2);
    assert.deepEqual(calls, ['done:stop']);
  }

  // 流中 error 事件：回调收到业务码，Promise 正常结束。
  {
    const errors: number[] = [];
    await streamAiChat(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '你好' }],
      },
      {
        fetchImpl: (async () =>
          sseResponse([
            'event: error\ndata: {"code":50205,"message":"模型服务暂时不可用","retryAfterSeconds":null,"reason":null}\n\n',
          ])) as typeof fetch,
        onErrorEvent: (event) => errors.push(event.code),
      },
    );
    assert.deepEqual(errors, [50205]);
  }

  // 只有心跳、没有 delta/done：按空响应处理。
  {
    await assert.rejects(
      streamAiChat(
        {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-test',
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: '你好' }],
        },
        {
          fetchImpl: (async () => sseResponse([': ping\n\n'])) as typeof fetch,
        },
      ),
      (error: unknown) => error instanceof AiStreamError && error.kind === 'empty-response',
    );
  }

  // 网络失败映射为 network，由页面提示检查地址/网络。
  {
    await assert.rejects(
      streamAiChat(
        {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-test',
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: '你好' }],
        },
        {
          fetchImpl: (async () => {
            throw new TypeError('fetch failed');
          }) as typeof fetch,
        },
      ),
      (error: unknown) => error instanceof AiStreamError && error.kind === 'network',
    );
  }

  // 连接超时：fetch 一直不返回，15s 的超时被测试缩短后应中止并抛超时。
  {
    await assert.rejects(
      streamAiChat(
        {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-test',
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: '你好' }],
        },
        {
          timeouts: { connectMs: 20 },
          fetchImpl: ((_input: RequestInfo | URL, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(new DOMException('Aborted', 'AbortError'));
              });
            })) as typeof fetch,
        },
      ),
      (error: unknown) => error instanceof AiStreamError && error.kind === 'connect-timeout',
    );
  }

  // 用户主动停止：外部 abort 抛 AbortError，页面据此标记“已停止”而不是失败。
  {
    const controller = new AbortController();
    await assert.rejects(
      streamAiChat(
        {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-test',
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: '你好' }],
        },
        {
          signal: controller.signal,
          timeouts: { idleMs: 60_000 },
          fetchImpl: ((_input: RequestInfo | URL, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(new DOMException('Aborted', 'AbortError'));
              });
              setTimeout(() => controller.abort(), 10);
            })) as typeof fetch,
        },
      ),
      (error: unknown) => error instanceof AiAbortError,
    );
  }

  userClient.defaults.adapter = originalAdapter;
  console.log('ai api contract passed');
})();
