import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { AiConfig } from './ai.config';
import {
  AI_ERROR_CODES,
  AI_MAX_ERROR_BODY_BYTES,
  AI_MAX_TOTAL_MESSAGE_LENGTH,
  AI_SSE_EVENT,
  AI_SSE_HEARTBEAT,
  AI_SYSTEM_PROMPT,
  AI_UPSTREAM_USER_AGENT,
} from './ai.constants';
import {
  mapTransportError,
  mapUpstreamError,
} from './ai-error.mapper';
import {
  AiProxyException,
  AiTransportError,
  createAiError,
} from './ai.errors';
import { AiRateLimitService } from './ai-rate-limit.service';
import { AiUrlPolicy } from './ai-url.policy';
import type { SseMessage } from './ai-sse.parser';
import { SseParser } from './ai-sse.parser';
import type {
  AiChatInput,
  AiChatMessageInput,
  AiCheckedBy,
  AiCredentialsInput,
  AiModelInput,
  AiRateLimitBucket,
  AiResolvedTarget,
} from './ai.types';
import {
  AiUpstreamClient,
  type AiUpstreamResponse,
  type AiUpstreamTimeouts,
} from './ai-upstream.client';

/** 模型列表结果；baseUrl 是服务端归一化后的地址，前端应保存该值。 */
export interface AiModelsResult {
  baseUrl: string;
  models: string[];
}

/** 测试连接结果；checkedBy 表示本次是通过模型列表还是最小对话确认可用。 */
export interface AiTestResult {
  ok: true;
  baseUrl: string;
  model: string;
  checkedBy: AiCheckedBy;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSuccessStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isJsonContentType(value: string | string[] | undefined): boolean {
  const header = headerValue(value);
  return typeof header === 'string' && header.toLowerCase().includes('application/json');
}

/**
 * AI 转发业务编排。
 *
 * 负责限流、地址安全解析、模型列表/测试连接/流式对话和错误映射；
 * 不在服务端保存 Base URL、Key、对话正文或任何账本数据。
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly config: AiConfig,
    private readonly urlPolicy: AiUrlPolicy,
    private readonly upstream: AiUpstreamClient,
    private readonly rateLimit: AiRateLimitService,
  ) {}

  /**
   * 获取模型列表。
   *
   * 地址在访问上游前完成归一化和 SSRF 校验；空列表按成功返回，由前端引导手动输入。
   */
  async listModels(userId: string, dto: AiCredentialsInput): Promise<AiModelsResult> {
    const startedAt = Date.now();
    this.assertEnabled();
    this.consumeRate(userId, 'models');
    const { baseUrl, apiKey } = this.readCredentials(dto);
    const target = await this.urlPolicy.resolve(baseUrl);

    try {
      const models = await this.fetchModels(target, apiKey, this.defaultTimeouts());
      this.logOutcome('models', startedAt, 200);
      return { baseUrl: target.baseUrl, models };
    } catch (error) {
      const mapped = this.mapError(error);
      this.logOutcome('models', startedAt, mapped.code);
      throw mapped;
    }
  }

  /**
   * 测试地址、Key 和模型是否可用。
   *
   * 优先用模型列表确认模型存在；列表不支持或为空时改发一次 max_tokens=1 的
   * 非流式对话，两次调用共享 testTimeoutMs 总预算（默认 20 秒），且不修改任何服务端状态。
   */
  async testConnection(userId: string, dto: AiModelInput): Promise<AiTestResult> {
    const startedAt = Date.now();
    this.assertEnabled();
    this.consumeRate(userId, 'test');
    const { baseUrl, apiKey } = this.readCredentials(dto);
    const model = this.readModel(dto.model);
    const target = await this.urlPolicy.resolve(baseUrl);
    const deadline = Date.now() + this.config.testTimeoutMs;

    let models: string[] | null = null;
    try {
      models = await this.fetchModels(target, apiKey, this.timeoutsWithin(deadline));
    } catch (error) {
      const mapped = this.mapError(error);
      // 模型列表接口不可用或无法解析时，按产品规则改发最小对话请求。
      if (
        mapped.code === AI_ERROR_CODES.MODELS_UNSUPPORTED ||
        mapped.code === AI_ERROR_CODES.UPSTREAM_INVALID_RESPONSE
      ) {
        models = null;
      } else {
        this.logOutcome('test', startedAt, mapped.code);
        throw mapped;
      }
    }

    if (models && models.length > 0) {
      if (models.includes(model)) {
        this.logOutcome('test', startedAt, 200);
        return {
          ok: true,
          baseUrl: target.baseUrl,
          model,
          checkedBy: 'models',
        };
      }
      const notFound = createAiError(AI_ERROR_CODES.MODEL_NOT_FOUND);
      this.logOutcome('test', startedAt, notFound.code);
      throw notFound;
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      const timeout = createAiError(AI_ERROR_CODES.TOTAL_TIMEOUT);
      this.logOutcome('test', startedAt, timeout.code);
      throw timeout;
    }

    try {
      await this.fetchChatProbe(target, apiKey, model, remainingMs);
      this.logOutcome('test', startedAt, 200);
      return {
        ok: true,
        baseUrl: target.baseUrl,
        model,
        checkedBy: 'chat',
      };
    } catch (error) {
      const mapped = this.mapError(error);
      this.logOutcome('test', startedAt, mapped.code);
      throw mapped;
    }
  }

  /**
   * 流式对话。
   *
   * 在写 SSE 响应头之前，所有失败都抛 AiProxyException，由全局过滤器返回 JSON；
   * 写头之后只能通过 event: error 结束，不能再改 HTTP 状态码。
   */
  async streamChat(userId: string, dto: AiChatInput, res: Response): Promise<void> {
    const startedAt = Date.now();
    this.assertEnabled();
    this.consumeRate(userId, 'chat');
    const { baseUrl, apiKey } = this.readCredentials(dto);
    const model = this.readModel(dto.model);
    this.assertMessages(dto.messages);
    const target = await this.urlPolicy.resolve(baseUrl);

    // 先只拿到响应头：此时还来得及把上游失败映射成普通 JSON 错误。
    const upstream = await this.openChat(target, apiKey, model, dto.messages);
    if (!isSuccessStatus(upstream.statusCode)) {
      const body = await this.readErrorBodyMapped(upstream, startedAt, upstream.statusCode);
      const mapped = mapUpstreamError({
        status: upstream.statusCode,
        body,
        retryAfter: headerValue(upstream.headers['retry-after']),
        context: 'chat',
        secret: apiKey,
      });
      this.logOutcome('chat', startedAt, mapped.code, upstream.statusCode);
      throw mapped;
    }
    // 有的网关用 200 + JSON 返回错误；在写 SSE 头之前按无法解析处理。
    if (isJsonContentType(upstream.headers['content-type'])) {
      const body = await this.readErrorBodyMapped(upstream, startedAt, upstream.statusCode);
      const mapped = mapUpstreamError({
        status: 200,
        body,
        context: 'chat',
        secret: apiKey,
      });
      this.logOutcome('chat', startedAt, mapped.code, upstream.statusCode);
      throw mapped;
    }

    // 从这里开始交给 pipeChat 写 SSE 头；之后失败只能写 error 事件。
    const code = await this.pipeChat(upstream, res, model, apiKey);
    this.logOutcome('chat', startedAt, code, upstream.statusCode);
  }

  /**
   * 把上游 SSE 转成项目事件并写入客户端。
   *
   * 返回本次请求的业务码用于日志；客户端主动关闭不算失败，不写错误事件。
   */
  private async pipeChat(
    upstream: AiUpstreamResponse,
    res: Response,
    model: string,
    apiKey: string,
  ): Promise<number> {
    // 写头后 HTTP 状态码固定为 200，后续失败只能通过 event: error 表达。
    this.writeSseHeaders(res);
    let clientClosed = false;
    const onClose = (): void => {
      if (!res.writableEnded) {
        clientClosed = true;
        upstream.abort();
      }
    };
    res.on('close', onClose);

    // 心跳用于穿过代理的空闲超时；客户端断开时写入失败由 close 统一处理。
    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(AI_SSE_HEARTBEAT);
      } catch {
        // 客户端已断开时由 close 事件统一处理，心跳失败不需要额外报错。
      }
    }, this.config.heartbeatMs);
    heartbeat.unref?.();

    const parser = new SseParser(this.config.sseEventMaxBytes);
    const decoder = new TextDecoder();
    let outcomeCode = 200;
    let contentReceived = false;
    let finishReason: string | null = null;
    let done = false;
    let totalBytes = 0;

    const handleMessage = async (message: SseMessage): Promise<void> => {
      // [DONE] 是 OpenAI 兼容流的结束哨兵，不是可解析的 JSON。
      if (message.data.trim() === '[DONE]') {
        done = true;
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(message.data);
      } catch {
        throw createAiError(AI_ERROR_CODES.UPSTREAM_INVALID_RESPONSE);
      }
      // 有的网关在 200 的 SSE 里回 error 对象，仍按业务错误处理。
      if (isRecord(payload) && payload.error !== undefined) {
        throw mapUpstreamError({
          status: 400,
          body: payload,
          context: 'chat',
          secret: apiKey,
        });
      }
      const choices =
        isRecord(payload) && Array.isArray(payload.choices) ? payload.choices : [];
      const choice = isRecord(choices[0]) ? choices[0] : undefined;
      const delta = choice && isRecord(choice.delta) ? choice.delta : undefined;
      const deltaContent =
        delta && typeof delta.content === 'string' ? delta.content : '';
      if (deltaContent) {
        contentReceived = true;
        await this.writeSse(res, AI_SSE_EVENT.DELTA, { content: deltaContent });
      }
      if (choice && typeof choice.finish_reason === 'string') {
        finishReason = choice.finish_reason;
      }
    };

    try {
      await this.writeSse(res, AI_SSE_EVENT.META, { model });
      for await (const chunk of upstream.chunks()) {
        if (clientClosed) return outcomeCode;
        totalBytes += chunk.length;
        // 总响应字节兜底，防止上游用超长流耗尽连接和内存。
        if (totalBytes > this.config.chatMaxBytes) {
          throw createAiError(AI_ERROR_CODES.RESPONSE_TOO_LARGE);
        }
        for (const message of parser.feed(decoder.decode(chunk, { stream: true }))) {
          await handleMessage(message);
        }
      }
      const tail = decoder.decode();
      if (tail) {
        for (const message of parser.feed(tail)) {
          await handleMessage(message);
        }
      }
      for (const message of parser.end()) {
        await handleMessage(message);
      }

      // 内容被过滤时没有可用回复，按错误提示而不是空 done 处理。
      if (finishReason === 'content_filter') {
        throw createAiError(AI_ERROR_CODES.UPSTREAM_REJECTED, {
          message: '内容被模型服务安全策略拒绝',
          data: { reason: 'content_filter' },
        });
      }
      // 既无 [DONE] 也无 finish_reason：有内容视为中断，无内容视为空响应。
      if (!done && !finishReason) {
        throw createAiError(
          contentReceived
            ? AI_ERROR_CODES.STREAM_INTERRUPTED
            : AI_ERROR_CODES.EMPTY_RESPONSE,
        );
      }
      await this.writeSse(res, AI_SSE_EVENT.DONE, {
        finishReason: finishReason ?? 'stop',
      });
    } catch (error) {
      if (clientClosed) return 200;
      if (error instanceof AiTransportError && error.kind === 'ABORTED') return 200;
      const mapped = this.mapError(error);
      outcomeCode = mapped.code;
      await this.writeSseError(res, mapped);
    } finally {
      clearInterval(heartbeat);
      res.off('close', onClose);
      upstream.abort();
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
    return outcomeCode;
  }

  /** 请求 /models 并解析为去重后的模型 id；所有错误已映射为 AiProxyException。 */
  private async fetchModels(
    target: AiResolvedTarget,
    apiKey: string,
    timeouts: AiUpstreamTimeouts,
  ): Promise<string[]> {
    try {
      const upstream = await this.upstream.open(target, {
        method: 'GET',
        path: this.joinPath(target.pathPrefix, 'models'),
        headers: this.upstreamHeaders(apiKey, 'application/json'),
        timeouts,
      });
      if (!isSuccessStatus(upstream.statusCode)) {
        const body = await this.readErrorBody(upstream);
        throw mapUpstreamError({
          status: upstream.statusCode,
          body,
          retryAfter: headerValue(upstream.headers['retry-after']),
          context: 'models',
          secret: apiKey,
        });
      }
      const body = await this.readJsonBody(upstream, this.config.modelsMaxBytes);
      return this.parseModels(body);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  /** 测试连接回退路径：只发一条 ping，验证模型存在且 Key 可用。 */
  private async fetchChatProbe(
    target: AiResolvedTarget,
    apiKey: string,
    model: string,
    remainingMs: number,
  ): Promise<void> {
    try {
      const upstream = await this.upstream.open(target, {
        method: 'POST',
        path: this.joinPath(target.pathPrefix, 'chat/completions'),
        headers: this.upstreamHeaders(apiKey, 'application/json'),
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'ping' }],
          // 最小输出，避免测试连接消耗用户额度；非流式便于直接判断 choices。
          max_tokens: 1,
          stream: false,
        }),
        timeouts: this.timeoutsWithin(Date.now() + remainingMs),
      });
      if (!isSuccessStatus(upstream.statusCode)) {
        const body = await this.readErrorBody(upstream);
        throw mapUpstreamError({
          status: upstream.statusCode,
          body,
          retryAfter: headerValue(upstream.headers['retry-after']),
          context: 'chat',
          secret: apiKey,
        });
      }
      const body = await this.readJsonBody(upstream, this.config.testMaxBytes);
      if (!isRecord(body) || !Array.isArray(body.choices) || body.choices.length === 0) {
        throw createAiError(AI_ERROR_CODES.EMPTY_RESPONSE);
      }
    } catch (error) {
      throw this.mapError(error);
    }
  }

  /** 构造对话请求；固定系统提示词放在最前面，客户端无法覆盖。 */
  private async openChat(
    target: AiResolvedTarget,
    apiKey: string,
    model: string,
    messages: AiChatMessageInput[],
  ): Promise<AiUpstreamResponse> {
    try {
      return await this.upstream.open(target, {
        method: 'POST',
        path: this.joinPath(target.pathPrefix, 'chat/completions'),
        headers: this.upstreamHeaders(apiKey, 'text/event-stream'),
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: AI_SYSTEM_PROMPT },
            ...messages.map((message) => ({
              role: message.role,
              content: message.content,
            })),
          ],
          stream: true,
        }),
        timeouts: this.defaultTimeouts(),
      });
    } catch (error) {
      throw this.mapError(error);
    }
  }

  /** 读取并解析 JSON 响应；空体或非法 JSON 统一返回无法解析错误。 */
  private async readJsonBody(
    upstream: AiUpstreamResponse,
    maxBytes: number,
  ): Promise<unknown> {
    const body = await upstream.readAll(maxBytes);
    if (body.length === 0) {
      throw createAiError(AI_ERROR_CODES.UPSTREAM_INVALID_RESPONSE);
    }
    try {
      return JSON.parse(body.toString('utf8'));
    } catch {
      throw createAiError(AI_ERROR_CODES.UPSTREAM_INVALID_RESPONSE);
    }
  }

  /** 读取错误体；读取阶段的传输错误也要映射并记录，避免裸异常穿透。 */
  private async readErrorBodyMapped(
    upstream: AiUpstreamResponse,
    startedAt: number,
    upstreamStatus: number,
  ): Promise<unknown> {
    try {
      return await this.readErrorBody(upstream);
    } catch (error) {
      const mapped = this.mapError(error);
      this.logOutcome('chat', startedAt, mapped.code, upstreamStatus);
      throw mapped;
    }
  }

  /**
   * 读取上游错误体。
   *
   * 最多 64 KiB，JSON 解析失败时回退为截断文本；超大错误体不解析，交由状态码映射。
   */
  private async readErrorBody(upstream: AiUpstreamResponse): Promise<unknown> {
    try {
      const buffer = await upstream.readAll(AI_MAX_ERROR_BODY_BYTES);
      if (buffer.length === 0) return undefined;
      const text = buffer.toString('utf8');
      try {
        return JSON.parse(text);
      } catch {
        return text.slice(0, 500);
      }
    } catch (error) {
      if (
        error instanceof AiTransportError &&
        error.kind === 'RESPONSE_TOO_LARGE'
      ) {
        return undefined;
      }
      throw error;
    }
  }

  /** 解析 OpenAI 风格 data[].id；去空、去重并保持首次出现顺序。 */
  private parseModels(body: unknown): string[] {
    if (!isRecord(body) || !Array.isArray(body.data)) {
      throw createAiError(AI_ERROR_CODES.UPSTREAM_INVALID_RESPONSE);
    }
    const models = body.data
      .map((item) =>
        isRecord(item) && typeof item.id === 'string' ? item.id.trim() : '',
      )
      .filter((id) => id.length > 0);
    return [...new Set(models)];
  }

  /** 校验消息语义：最后一条必须是 user，总字符数不超过硬上限。 */
  private assertMessages(messages: AiChatMessageInput[]): void {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'user') {
      throw createAiError(AI_ERROR_CODES.INVALID_MESSAGES);
    }
    const totalLength = messages.reduce(
      (total, message) => total + message.content.length,
      0,
    );
    if (totalLength > AI_MAX_TOTAL_MESSAGE_LENGTH) {
      throw createAiError(AI_ERROR_CODES.INVALID_MESSAGES);
    }
  }

  /** 去除凭证首尾空白；DTO 已校验长度，这里拒绝纯空白值。 */
  private readCredentials(dto: AiCredentialsInput): {
    baseUrl: string;
    apiKey: string;
  } {
    const baseUrl = dto.baseUrl.trim();
    const apiKey = dto.apiKey.trim();
    if (!baseUrl || !apiKey) {
      throw createAiError(AI_ERROR_CODES.INVALID_REQUEST);
    }
    return { baseUrl, apiKey };
  }

  /** 去除模型名首尾空白；空模型不能发往上游。 */
  private readModel(model: string): string {
    const trimmed = model.trim();
    if (!trimmed) throw createAiError(AI_ERROR_CODES.INVALID_REQUEST);
    return trimmed;
  }

  /** 总开关关闭时在访问上游前直接返回 50301，不消耗用户额度。 */
  private assertEnabled(): void {
    if (!this.config.enabled) {
      throw createAiError(AI_ERROR_CODES.DISABLED);
    }
  }

  /** 按用户和接口扣减额度；超限由限流器抛 42901。 */
  private consumeRate(userId: string, bucket: AiRateLimitBucket): void {
    this.rateLimit.consume(userId, bucket);
  }

  /**
   * 固定上游请求头。
   *
   * Key 只写入 Authorization，不复制到 URL、日志或响应；identity 编码避免 gzip 破坏 SSE 增量。
   */
  private upstreamHeaders(
    apiKey: string,
    accept: string,
  ): Record<string, string> {
    return {
      authorization: `Bearer ${apiKey}`,
      accept,
      'accept-encoding': 'identity',
      'content-type': 'application/json',
      'user-agent': AI_UPSTREAM_USER_AGENT,
    };
  }

  /** 拼接归一化路径前缀和固定端点，避免出现双斜杠。 */
  private joinPath(prefix: string, endpoint: string): string {
    const base = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    return `${base}/${endpoint}`;
  }

  /** 普通请求的完整超时预算。 */
  private defaultTimeouts(): AiUpstreamTimeouts {
    return {
      connectMs: this.config.connectTimeoutMs,
      firstByteMs: this.config.firstByteTimeoutMs,
      idleMs: this.config.idleTimeoutMs,
      totalMs: this.config.totalTimeoutMs,
    };
  }

  /** 测试连接共享一个截止时间：第二次上游调用只使用剩余预算。 */
  private timeoutsWithin(deadline: number): AiUpstreamTimeouts {
    const remaining = Math.max(1, deadline - Date.now());
    return {
      connectMs: Math.min(this.config.connectTimeoutMs, remaining),
      firstByteMs: Math.min(this.config.firstByteTimeoutMs, remaining),
      idleMs: Math.min(this.config.idleTimeoutMs, remaining),
      totalMs: remaining,
    };
  }

  /** 写 SSE 固定响应头；no-store/no-transform 和 X-Accel-Buffering 防止代理缓存或缓冲。 */
  private writeSseHeaders(res: Response): void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
  }

  /** 按项目协议写一个命名事件。 */
  private async writeSse(
    res: Response,
    event: string,
    data: unknown,
  ): Promise<void> {
    await this.writeRaw(res, `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  /** 流中错误事件；字段与普通 JSON 错误码保持一致，便于前端统一映射。 */
  private async writeSseError(
    res: Response,
    error: AiProxyException,
  ): Promise<void> {
    const data: Record<string, unknown> = {
      code: error.code,
      message: error.userMessage,
    };
    const retryAfterSeconds = error.data?.retryAfterSeconds;
    data.retryAfterSeconds =
      typeof retryAfterSeconds === 'number' ? retryAfterSeconds : null;
    const reason = error.data?.reason;
    data.reason = typeof reason === 'string' ? reason : null;
    const detail = error.data?.detail;
    if (typeof detail === 'string') {
      data.detail = detail;
    }
    try {
      await this.writeSse(res, AI_SSE_EVENT.ERROR, data);
    } catch {
      // 客户端已断开时无法再写错误事件，保留已生成内容即可。
    }
  }

  /**
   * 写入原始分片并处理背压。
   *
   * res.write 返回 false 时等待 drain；客户端关闭则立即中止，避免继续生成。
   */
  private async writeRaw(res: Response, chunk: string): Promise<void> {
    if (res.writableEnded || res.destroyed) {
      throw new AiTransportError('ABORTED', '请求已取消');
    }
    if (res.write(chunk)) return;
    await new Promise<void>((resolve, reject) => {
      const onDrain = (): void => {
        cleanup();
        resolve();
      };
      const onClose = (): void => {
        cleanup();
        reject(new AiTransportError('ABORTED', '请求已取消'));
      };
      const cleanup = (): void => {
        res.off('drain', onDrain);
        res.off('close', onClose);
      };
      res.once('drain', onDrain);
      res.once('close', onClose);
    });
  }

  /** 已映射的业务异常直接透传，其余统一收敛为传输层业务码。 */
  private mapError(error: unknown): AiProxyException {
    return error instanceof AiProxyException
      ? error
      : mapTransportError(error);
  }

  /** 记录一条不含敏感内容的请求结果：路由、业务码、上游状态和耗时。 */
  private logOutcome(
    route: 'models' | 'test' | 'chat',
    startedAt: number,
    code: number,
    upstreamStatus?: number,
  ): void {
    // 只记录路由、业务码、上游状态和耗时；不记录 URL、Key、模型或正文。
    this.logger.log(
      `ai.request route=${route} code=${code}${
        upstreamStatus === undefined ? '' : ` upstream=${upstreamStatus}`
      } durationMs=${Date.now() - startedAt}`,
    );
  }
}
