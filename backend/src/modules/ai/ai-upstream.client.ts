import { Injectable } from '@nestjs/common';
import * as http from 'node:http';
import * as https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { PassThrough } from 'node:stream';
import { AiTransportError } from './ai.errors';
import type { AiResolvedTarget } from './ai.types';

/** 上游请求四个阶段的超时预算；测试连接会按总截止时间动态收紧。 */
export interface AiUpstreamTimeouts {
  connectMs: number;
  firstByteMs: number;
  idleMs: number;
  totalMs: number;
}

/** 打开上游请求所需的固定参数；headers 由 Service 统一构造，禁止透传浏览器请求头。 */
export interface AiUpstreamOptions {
  method: 'GET' | 'POST';
  path: string;
  headers: Record<string, string>;
  body?: string;
  timeouts: AiUpstreamTimeouts;
  signal?: AbortSignal;
}

/** 已建立的响应：可整体读取或按字节流消费，并支持主动中止。 */
export interface AiUpstreamResponse {
  readonly statusCode: number;
  readonly headers: http.IncomingHttpHeaders;
  /** 读取完整响应体，超过上限时中止并抛出 RESPONSE_TOO_LARGE。 */
  readAll(maxBytes: number): Promise<Buffer>;
  /** 按原始字节分片迭代；客户端中止或上游中断时抛出传输错误。 */
  chunks(): AsyncIterable<Buffer>;
  abort(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 把 Node 网络错误收敛为固定文案的传输错误；只保留错误码，不拼接主机名或 URL。 */
function toTransportError(error: unknown): AiTransportError {
  if (error instanceof AiTransportError) return error;
  if (error instanceof Error && error.name === 'AbortError') {
    return new AiTransportError('ABORTED', '请求已取消');
  }
  const code =
    isRecord(error) && typeof error.code === 'string' ? error.code : undefined;
  return new AiTransportError('NETWORK', '无法连接模型服务', code);
}

/** 超时阶段到固定错误文案的映射，避免 Node 原始超时信息进入响应。 */
function timeoutError(
  kind: 'CONNECT_TIMEOUT' | 'FIRST_BYTE_TIMEOUT' | 'IDLE_TIMEOUT' | 'TOTAL_TIMEOUT',
): AiTransportError {
  switch (kind) {
    case 'CONNECT_TIMEOUT':
      return new AiTransportError(kind, '连接超时');
    case 'FIRST_BYTE_TIMEOUT':
      return new AiTransportError(kind, '模型响应超时');
    case 'IDLE_TIMEOUT':
      return new AiTransportError(kind, '模型响应超时');
    case 'TOTAL_TIMEOUT':
      return new AiTransportError(kind, '请求总时长超时');
  }
}

/**
 * 让连接层只使用已经校验过的 IP。
 *
 * 这里故意忽略 hostname 的再次解析：DNS 在校验后仍可能变化（重绑定），
 * 连接阶段重新查询会绕过 SSRF 校验，因此只从 addresses 中选址。
 */
function createPinnedLookup(addresses: AiResolvedTarget['addresses']): LookupFunction {
  return (_hostname, options, callback) => {
    const family =
      typeof options.family === 'number' ? options.family : undefined;
    const candidates =
      family === 4 || family === 6
        ? addresses.filter((item) => item.family === family)
        : addresses;
    const list = candidates.length > 0 ? candidates : addresses;

    if (list.length === 0) {
      const error: NodeJS.ErrnoException = new Error('没有可用地址');
      error.code = 'ENOTFOUND';
      callback(error, '', 0);
      return;
    }
    if (options.all) {
      callback(
        null,
        list.map((item) => ({ address: item.address, family: item.family })),
      );
      return;
    }
    callback(null, list[0].address, list[0].family);
  };
}

/** 包装 IncomingMessage：用 PassThrough 承接背压，并统一 end/error/abort 语义。 */
class NodeUpstreamResponse implements AiUpstreamResponse {
  // 64 KiB 足以吸收网络抖动，又不会在客户端慢读时无限堆积。
  private readonly pass = new PassThrough({ highWaterMark: 64 * 1024 });
  private ended = false;
  private sawData = false;

  constructor(
    private readonly incoming: http.IncomingMessage,
    private readonly hooks: {
      onFirstByte: () => void;
      onData: () => void;
      onEnd: () => void;
    },
  ) {
    // 消费端可能晚于构造开始读取；空监听避免错误事件在无人消费时变成未处理异常。
    this.pass.on('error', () => undefined);

    incoming.on('data', () => {
      if (!this.sawData) {
        this.sawData = true;
        this.hooks.onFirstByte();
      }
      this.hooks.onData();
    });
    incoming.on('end', () => {
      if (this.ended) return;
      this.ended = true;
      this.hooks.onEnd();
    });
    incoming.on('error', (error) => this.destroyWith(toTransportError(error)));
    incoming.on('aborted', () =>
      this.destroyWith(new AiTransportError('STREAM_INTERRUPTED', '模型响应中断')),
    );
    incoming.on('close', () => {
      if (this.ended || this.incoming.complete) return;
      this.destroyWith(new AiTransportError('STREAM_INTERRUPTED', '模型响应中断'));
    });
    incoming.pipe(this.pass);
  }

  get statusCode(): number {
    return this.incoming.statusCode ?? 0;
  }

  get headers(): http.IncomingHttpHeaders {
    return this.incoming.headers;
  }

  async readAll(maxBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of this.chunks()) {
      total += chunk.length;
      if (total > maxBytes) {
        const error = new AiTransportError(
          'RESPONSE_TOO_LARGE',
          '上游响应超过大小限制',
        );
        this.destroyWith(error);
        throw error;
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  /** 按原始字节分片迭代；错误统一转成传输错误，调用方不需要识别 Node 错误。 */
  async *chunks(): AsyncIterable<Buffer> {
    try {
      for await (const chunk of this.pass) {
        yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      }
    } catch (error) {
      throw toTransportError(error);
    }
  }

  /** 主动中止：客户端停止生成、超时或清理时使用，不向上游补写任何内容。 */
  abort(): void {
    this.destroyWith(new AiTransportError('ABORTED', '请求已取消'));
  }

  /** 幂等销毁响应和请求；ended 保证 end/error/abort 竞争时只执行一次。 */
  destroyWith(error: AiTransportError): void {
    if (this.ended) return;
    this.ended = true;
    this.hooks.onEnd();
    this.incoming.unpipe(this.pass);
    this.incoming.destroy();
    this.pass.destroy(error);
  }
}

/** 用 Node 原生 HTTP(S) 访问上游；不引入厂商 SDK，也不跟随重定向。 */
@Injectable()
export class AiUpstreamClient {
  /**
   * 打开上游请求。
   *
   * 校验后的 IP 通过自定义 lookup 固定给连接层，不在连接阶段重新解析；
   * 响应头到达后即返回，首包/空闲/总时长由响应阶段继续计时。
   */
  async open(
    target: AiResolvedTarget,
    options: AiUpstreamOptions,
  ): Promise<AiUpstreamResponse> {
    if (options.signal?.aborted) {
      throw new AiTransportError('ABORTED', '请求已取消');
    }

    return new Promise<AiUpstreamResponse>((resolve, reject) => {
      let settled = false;
      let response: NodeUpstreamResponse | undefined;
      let firstByteTimer: NodeJS.Timeout | undefined;
      let idleTimer: NodeJS.Timeout | undefined;

      const clearTimer = (timer: NodeJS.Timeout | undefined): void => {
        if (timer) clearTimeout(timer);
      };
      const cleanup = (): void => {
        clearTimer(connectTimer);
        clearTimer(firstByteTimer);
        clearTimer(idleTimer);
        clearTimer(totalTimer);
        options.signal?.removeEventListener('abort', onAbort);
      };
      const failBeforeResponse = (error: AiTransportError): void => {
        if (settled) return;
        settled = true;
        cleanup();
        request?.destroy();
        reject(error);
      };
      const failResponse = (kind: 'CONNECT_TIMEOUT' | 'FIRST_BYTE_TIMEOUT' | 'IDLE_TIMEOUT' | 'TOTAL_TIMEOUT'): void => {
        const error = timeoutError(kind);
        if (response) {
          response.destroyWith(error);
        } else {
          failBeforeResponse(error);
        }
      };
      const resetIdle = (): void => {
        clearTimer(idleTimer);
        idleTimer = setTimeout(
          () => failResponse('IDLE_TIMEOUT'),
          options.timeouts.idleMs,
        );
        idleTimer.unref?.();
      };
      const onAbort = (): void => {
        const error = new AiTransportError('ABORTED', '请求已取消');
        if (response) response.destroyWith(error);
        else failBeforeResponse(error);
      };

      const headers: Record<string, string> = { ...options.headers };
      if (options.body !== undefined) {
        headers['content-length'] = String(Buffer.byteLength(options.body));
      }

      const requestOptions: https.RequestOptions = {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        method: options.method,
        path: options.path,
        headers,
        lookup: createPinnedLookup(target.addresses),
      };
      // 连接使用固定 IP，但 TLS SNI/证书仍按原域名校验；IP 字面量不能设置 SNI。
      if (target.protocol === 'https:' && isIP(target.hostname) === 0) {
        requestOptions.servername = target.hostname;
      }

      const onResponse = (incoming: http.IncomingMessage): void => {
        if (settled) {
          incoming.resume();
          incoming.destroy();
          return;
        }
        settled = true;
        clearTimer(connectTimer);
        response = new NodeUpstreamResponse(incoming, {
          onFirstByte: () => {
            clearTimer(firstByteTimer);
            resetIdle();
          },
          onData: () => resetIdle(),
          onEnd: () => cleanup(),
        });
        resolve(response);
      };

      const request =
        target.protocol === 'https:'
          ? https.request(requestOptions, onResponse)
          : http.request(requestOptions, onResponse);

      // 连接超时覆盖 TCP 和 TLS 握手；响应头到达后立即清理。
      const connectTimer = setTimeout(
        () => failResponse('CONNECT_TIMEOUT'),
        options.timeouts.connectMs,
      );
      connectTimer.unref?.();
      // 总时长兜底，防止上游持续缓慢输出或客户端长期不 drain。
      const totalTimer = setTimeout(
        () => failResponse('TOTAL_TIMEOUT'),
        options.timeouts.totalMs,
      );
      totalTimer.unref?.();

      // keep-alive 复用连接时不会再有 connect 事件，直接视为连接已就绪。
      request.on('socket', (socket) => {
        if (!socket.connecting) {
          clearTimer(connectTimer);
          return;
        }
        const connectedEvent =
          target.protocol === 'https:' ? 'secureConnect' : 'connect';
        socket.once(connectedEvent, () => clearTimer(connectTimer));
        socket.once('close', () => clearTimer(connectTimer));
      });

      // 首包计时从请求体发送完成开始；响应头可能先到但没有内容，所以不在这里清除。
      request.once('finish', () => {
        if (settled) return;
        firstByteTimer = setTimeout(
          () => failResponse('FIRST_BYTE_TIMEOUT'),
          options.timeouts.firstByteMs,
        );
        firstByteTimer.unref?.();
      });

      // 响应头之后 request 仍可能报错；优先转交给响应对象，让消费端统一处理。
      request.on('error', (error) => {
        const mapped = toTransportError(error);
        if (response) response.destroyWith(mapped);
        else failBeforeResponse(mapped);
      });

      options.signal?.addEventListener('abort', onAbort, { once: true });
      if (options.signal?.aborted) onAbort();

      if (options.body === undefined) {
        request.end();
      } else {
        request.end(options.body);
      }
    });
  }
}
