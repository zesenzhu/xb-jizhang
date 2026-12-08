import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AiResolvedTarget } from './ai.types';
import {
  AiUpstreamClient,
  type AiUpstreamTimeouts,
} from './ai-upstream.client';

let server: http.Server | undefined;

async function startServer(
  handler: http.RequestListener,
): Promise<{ port: number }> {
  server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server?.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  return { port: address.port };
}

function target(port: number): AiResolvedTarget {
  return {
    baseUrl: 'http://127.0.0.1',
    protocol: 'http:',
    hostname: '127.0.0.1',
    port,
    pathPrefix: '/v1',
    addresses: [{ address: '127.0.0.1', family: 4 }],
  };
}

const defaultTimeouts: AiUpstreamTimeouts = {
  connectMs: 1_000,
  firstByteMs: 1_000,
  idleMs: 1_000,
  totalMs: 5_000,
};

afterEach(async () => {
  if (!server) return;
  const current = server;
  server = undefined;
  (current as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
  await new Promise<void>((resolve) => current.close(() => resolve()));
});

describe('AiUpstreamClient', () => {
  it('给定本地 mock 服务返回 JSON，当读取，则返回状态和完整响应体', async () => {
    const { port } = await startServer((_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end('{"ok":true}');
    });
    const client = new AiUpstreamClient();

    const upstream = await client.open(target(port), {
      method: 'GET',
      path: '/v1/models',
      headers: { authorization: 'Bearer test' },
      timeouts: defaultTimeouts,
    });

    expect(upstream.statusCode).toBe(200);
    await expect(upstream.readAll(1024)).resolves.toEqual(
      Buffer.from('{"ok":true}'),
    );
  });

  it('给定响应体超过上限，当读取，则中止并返回超限错误', async () => {
    const { port } = await startServer((_request, response) => {
      response.end('x'.repeat(100));
    });
    const client = new AiUpstreamClient();

    const upstream = await client.open(target(port), {
      method: 'GET',
      path: '/v1/models',
      headers: {},
      timeouts: defaultTimeouts,
    });

    await expect(upstream.readAll(10)).rejects.toMatchObject({
      kind: 'RESPONSE_TOO_LARGE',
    });
  });

  it('给定上游一直不返回首包，当等待，则按首包超时失败', async () => {
    const { port } = await startServer(() => {
      // 故意不结束响应，模拟模型服务无响应。
    });
    const client = new AiUpstreamClient();

    await expect(
      client.open(target(port), {
        method: 'POST',
        path: '/v1/chat/completions',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        timeouts: {
          connectMs: 500,
          firstByteMs: 100,
          idleMs: 1_000,
          totalMs: 5_000,
        },
      }),
    ).rejects.toMatchObject({ kind: 'FIRST_BYTE_TIMEOUT' });
  });

  it('给定上游返回 302，当打开，则保留状态码且不自动跟随', async () => {
    const { port } = await startServer((_request, response) => {
      response.writeHead(302, { location: 'https://example.com/next' });
      response.end();
    });
    const client = new AiUpstreamClient();

    const upstream = await client.open(target(port), {
      method: 'GET',
      path: '/v1/models',
      headers: {},
      timeouts: defaultTimeouts,
    });

    expect(upstream.statusCode).toBe(302);
    await expect(upstream.readAll(1024)).resolves.toHaveLength(0);
  });

  it('给定流式响应，当客户端中止，则迭代器以中止错误结束', async () => {
    const { port } = await startServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: first\n\n');
      setTimeout(() => {
        if (!response.writableEnded) response.write('data: second\n\n');
      }, 50);
    });
    const client = new AiUpstreamClient();

    const upstream = await client.open(target(port), {
      method: 'POST',
      path: '/v1/chat/completions',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      timeouts: defaultTimeouts,
    });
    const iterator = upstream.chunks()[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value?.toString()).toContain('data: first');

    upstream.abort();

    const next = await iterator.next().catch((error: unknown) => error);
    expect(next).toMatchObject({ kind: 'ABORTED' });
  });
});
