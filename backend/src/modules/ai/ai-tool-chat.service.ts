import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import {
  AI_ERROR_CODES,
  AI_MAX_ERROR_BODY_BYTES,
  AI_SSE_EVENT,
  AI_SSE_HEARTBEAT,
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
import { AiConfig } from './ai.config';
import { AiLedgerContextService } from './ai-ledger-context.service';
import { AiRateLimitService } from './ai-rate-limit.service';
import { AiSseWriter } from './ai-sse.writer';
import { SseParser, type SseMessage } from './ai-sse.parser';
import { AI_TOOL_NAMES } from './ai-tools.registry';
import { AiToolsService } from './ai-tools.service';
import type { AiToolContext, AiToolEnvelope, AiToolName } from './ai-tool.types';
import type {
  AiChatInput,
  AiCitation,
  AiLedgerContext,
  AiResolvedTarget,
} from './ai.types';
import {
  AiUpstreamClient,
  type AiUpstreamResponse,
} from './ai-upstream.client';

interface PendingToolCall {
  index: number;
  id: string;
  name: string;
  argumentsText: string;
}

interface RoundResult {
  content: string;
  calls: PendingToolCall[];
  finishReason: string | null;
  done: boolean;
}

type UpstreamMessage = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * 账本数据模式的工具循环。
 *
 * 负责携带固定工具清单请求模型、累积流式 tool_calls、串行执行工具、回填结果，
 * 并在最多 3 轮/6 次调用内完成回答。所有工具执行都复用现有只读 Service。
 */
@Injectable()
export class AiToolChatService {
  private readonly logger = new Logger(AiToolChatService.name);

  constructor(
    private readonly config: AiConfig,
    private readonly upstream: AiUpstreamClient,
    private readonly tools: AiToolsService,
    private readonly rateLimit: AiRateLimitService,
    private readonly ledgerContext: AiLedgerContextService,
    private readonly sseWriter: AiSseWriter,
  ) {}

  /** 运行一次账本数据模式对话；预流错误抛出，已写 SSE 后转为 error 事件。 */
  async stream(
    userId: string,
    dto: AiChatInput,
    target: AiResolvedTarget,
    apiKey: string,
    model: string,
    ledger: AiLedgerContext,
    res: Response,
  ): Promise<void> {
    const startedAt = Date.now();
    const includeNotes = dto.includeNotes === true;
    const context: AiToolContext = {
      userId,
      ledger,
      includeNotes,
      nextRef: 0,
      citationSeq: 0,
      refs: new Map(),
    };
    const messages: UpstreamMessage[] = [
      {
        role: 'system',
        content: this.ledgerContext.buildSystemPrompt(ledger, includeNotes),
      },
      ...dto.messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    ];
    const toolDefinitions = this.tools.getDefinitions();
    const citations: AiCitation[] = [];
    let headersWritten = false;
    let clientClosed = false;
    let currentUpstream: AiUpstreamResponse | undefined;
    let heartbeat: NodeJS.Timeout | undefined;
    let toolRounds = 0;
    let totalCalls = 0;

    const onClose = (): void => {
      if (!res.writableEnded) {
        clientClosed = true;
        currentUpstream?.abort();
      }
    };
    res.on('close', onClose);

    try {
      for (let requestIndex = 0; ; requestIndex += 1) {
        if (requestIndex > this.config.toolMaxRounds) {
          throw createAiError(AI_ERROR_CODES.TOOL_LIMIT_EXCEEDED);
        }
        const upstream = await this.openRound(
          target,
          apiKey,
          model,
          messages,
          toolDefinitions,
        );
        currentUpstream = upstream;
        if (clientClosed) return;

        if (!headersWritten) {
          this.sseWriter.writeHeaders(res);
          headersWritten = true;
          await this.sseWriter.writeEvent(res, AI_SSE_EVENT.META, {
            model,
            dataMode: true,
            ledger: {
              name: ledger.name,
              currency: ledger.currency,
              timezone: ledger.timezone,
              role: ledger.role,
              readonly: true,
            },
          });
          heartbeat = setInterval(() => {
            if (res.writableEnded || res.destroyed) return;
            try {
              res.write(AI_SSE_HEARTBEAT);
            } catch {
              // 断开由 close 事件统一处理。
            }
          }, this.config.heartbeatMs);
          heartbeat.unref?.();
        }

        const round = await this.consumeRound(upstream, res, apiKey);
        if (round.finishReason === 'content_filter') {
          throw createAiError(AI_ERROR_CODES.UPSTREAM_REJECTED, {
            message: '内容被模型服务安全策略拒绝',
            data: { reason: 'content_filter' },
          });
        }

        if (round.calls.length === 0) {
          const finalContent = round.content.trim();
          if (!round.done && !round.finishReason) {
            throw createAiError(
              finalContent
                ? AI_ERROR_CODES.STREAM_INTERRUPTED
                : AI_ERROR_CODES.EMPTY_RESPONSE,
            );
          }
          if (!finalContent) {
            throw createAiError(AI_ERROR_CODES.EMPTY_RESPONSE);
          }
          await this.sseWriter.writeEvent(res, AI_SSE_EVENT.DONE, {
            finishReason: round.finishReason ?? 'stop',
            citations,
            dataAsOf: new Date().toISOString(),
          });
          this.logOutcome('chat', startedAt, 200, totalCalls);
          return;
        }

        if (toolRounds >= this.config.toolMaxRounds) {
          throw createAiError(AI_ERROR_CODES.TOOL_LIMIT_EXCEEDED);
        }
        toolRounds += 1;
        totalCalls += round.calls.length;
        if (totalCalls > this.config.toolMaxCalls) {
          throw createAiError(AI_ERROR_CODES.TOOL_LIMIT_EXCEEDED);
        }

        messages.push({
          role: 'assistant',
          content: round.content || null,
          tool_calls: round.calls.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.argumentsText || '{}' },
          })),
        });

        for (const call of round.calls) {
          const executed = await this.executeCall(userId, call, context, res);
          citations.push(...executed.citations);
          dedupeCitations(citations, this.config.toolMaxCitations);
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify(executed.envelope),
          });
        }
      }
    } catch (error) {
      if (clientClosed) return;
      if (!headersWritten) {
        throw this.mapError(error);
      }
      const mapped = this.mapError(error);
      this.logOutcome('chat', startedAt, mapped.code, totalCalls);
      await this.sseWriter.writeError(res, mapped);
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      res.off('close', onClose);
      currentUpstream?.abort();
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  }

  private async openRound(
    target: AiResolvedTarget,
    apiKey: string,
    model: string,
    messages: UpstreamMessage[],
    tools: ReturnType<AiToolsService['getDefinitions']>,
  ): Promise<AiUpstreamResponse> {
    let upstream: AiUpstreamResponse;
    try {
      upstream = await this.upstream.open(target, {
        method: 'POST',
        path: `${target.pathPrefix.endsWith('/') ? target.pathPrefix.slice(0, -1) : target.pathPrefix}/chat/completions`,
        headers: {
          authorization: `Bearer ${apiKey}`,
          accept: 'text/event-stream',
          'accept-encoding': 'identity',
          'content-type': 'application/json',
          'user-agent': 'XiaobaoJizhang-AI-Proxy/1.0',
        },
        body: JSON.stringify({
          model,
          messages,
          tools,
          tool_choice: 'auto',
          stream: true,
        }),
        timeouts: {
          connectMs: this.config.connectTimeoutMs,
          firstByteMs: this.config.firstByteTimeoutMs,
          idleMs: this.config.idleTimeoutMs,
          totalMs: this.config.totalTimeoutMs,
        },
      });
    } catch (error) {
      throw this.mapError(error);
    }

    if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
      const body = await this.readErrorBody(upstream);
      throw mapUpstreamError({
        status: upstream.statusCode,
        body,
        retryAfter: headerValue(upstream.headers['retry-after']),
        context: 'chat',
        toolMode: true,
        secret: apiKey,
      });
    }
    if (isJsonContentType(upstream.headers['content-type'])) {
      const body = await this.readErrorBody(upstream);
      throw mapUpstreamError({
        status: 200,
        body,
        context: 'chat',
        toolMode: true,
        secret: apiKey,
      });
    }
    return upstream;
  }

  private async consumeRound(
    upstream: AiUpstreamResponse,
    res: Response,
    apiKey: string,
  ): Promise<RoundResult> {
    const parser = new SseParser(this.config.sseEventMaxBytes);
    const decoder = new TextDecoder();
    const calls = new Map<number, PendingToolCall>();
    let content = '';
    let finishReason: string | null = null;
    let done = false;
    let totalBytes = 0;

    const handle = async (message: SseMessage): Promise<void> => {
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
      if (isRecord(payload) && payload.error !== undefined) {
        throw mapUpstreamError({
          status: 400,
          body: payload,
          context: 'chat',
          toolMode: true,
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
        content += deltaContent;
        await this.sseWriter.writeEvent(res, AI_SSE_EVENT.DELTA, {
          content: deltaContent,
        });
      }
      if (delta && Array.isArray(delta.tool_calls)) {
        for (const rawCall of delta.tool_calls) {
          if (!isRecord(rawCall)) continue;
          const index = typeof rawCall.index === 'number' ? rawCall.index : calls.size;
          const current = calls.get(index) ?? {
            index,
            id: '',
            name: '',
            argumentsText: '',
          };
          if (typeof rawCall.id === 'string' && rawCall.id) current.id = rawCall.id;
          const fn = isRecord(rawCall.function) ? rawCall.function : undefined;
          if (fn && typeof fn.name === 'string') current.name += fn.name;
          if (fn && typeof fn.arguments === 'string') {
            current.argumentsText += fn.arguments;
          }
          calls.set(index, current);
        }
      }
      if (choice && typeof choice.finish_reason === 'string') {
        finishReason = choice.finish_reason;
      }
    };

    for await (const chunk of upstream.chunks()) {
      totalBytes += chunk.length;
      if (totalBytes > this.config.chatMaxBytes) {
        throw createAiError(AI_ERROR_CODES.RESPONSE_TOO_LARGE);
      }
      for (const message of parser.feed(decoder.decode(chunk, { stream: true }))) {
        await handle(message);
      }
    }
    const tail = decoder.decode();
    if (tail) {
      for (const message of parser.feed(tail)) await handle(message);
    }
    for (const message of parser.end()) await handle(message);

    const ordered = [...calls.values()]
      .sort((a, b) => a.index - b.index)
      .map((call, index) => ({
        ...call,
        id: call.id || `call_${index}`,
      }));
    return { content, calls: ordered, finishReason, done };
  }

  private async executeCall(
    userId: string,
    call: PendingToolCall,
    context: AiToolContext,
    res: Response,
  ): Promise<{ envelope: AiToolEnvelope; citations: AiCitation[] }> {
    const name = call.name.trim();
    const label = name ? this.labelForName(name) : '正在执行查询…';
    try {
      this.consumeToolRate(userId);
      await this.sseWriter.writeEvent(res, AI_SSE_EVENT.TOOL, {
        phase: 'start',
        label,
      });
    } catch (error) {
      throw this.mapError(error);
    }

    if (!name || !AI_TOOL_NAMES.has(name as AiToolName)) {
      const envelope: AiToolEnvelope = {
        ok: false,
        error: {
          code: 'UNKNOWN_TOOL',
          message: '不支持的查询工具',
        },
      };
      await this.writeToolFailure(res, '查询条件需要确认');
      return { envelope, citations: [] };
    }

    let args: unknown = {};
    if (call.argumentsText.trim()) {
      try {
        args = JSON.parse(call.argumentsText);
      } catch {
        const envelope: AiToolEnvelope = {
          ok: false,
          error: { code: 'INVALID_ARGUMENT', message: '工具参数不是有效 JSON' },
        };
        await this.writeToolFailure(res, '查询条件需要确认');
        return { envelope, citations: [] };
      }
    }

    try {
      const execution = await this.withTimeout(
        this.tools.execute(name as AiToolName, args, context),
        this.config.toolTimeoutMs,
      );
      if (execution.envelope.ok) {
        await this.sseWriter.writeEvent(res, AI_SSE_EVENT.TOOL, {
          phase: 'done',
          label: execution.doneLabel,
        });
      } else {
        await this.writeToolFailure(res, execution.doneLabel);
      }
      return {
        envelope: execution.envelope,
        citations: execution.citations,
      };
    } catch (error) {
      throw this.mapToolError(error);
    }
  }

  private async writeToolFailure(res: Response, label: string): Promise<void> {
    await this.sseWriter.writeEvent(res, AI_SSE_EVENT.TOOL, {
      phase: 'error',
      label,
    });
  }

  private consumeToolRate(userId: string): void {
    try {
      this.rateLimit.consume(userId, 'tools');
    } catch (error) {
      if (error instanceof AiProxyException && error.code === AI_ERROR_CODES.RATE_LIMITED) {
        throw createAiError(AI_ERROR_CODES.TOOL_RATE_LIMITED, {
          data: error.data,
        });
      }
      throw error;
    }
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(createAiError(AI_ERROR_CODES.TOOL_TIMEOUT)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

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
      throw this.mapError(error);
    }
  }

  private mapToolError(error: unknown): AiProxyException {
    if (error instanceof AiProxyException) return error;
    if (error instanceof HttpException) {
      const status = error.getStatus();
      if (status === 403 || status === 404) {
        return createAiError(AI_ERROR_CODES.LEDGER_ACCESS_DENIED);
      }
      if (status >= 400 && status < 500) {
        return createAiError(AI_ERROR_CODES.UPSTREAM_REJECTED, {
          message: '查询条件不合法',
          data: { reason: 'invalid_request' },
        });
      }
    }
    return createAiError(AI_ERROR_CODES.TOOL_EXECUTION_FAILED);
  }

  private mapError(error: unknown): AiProxyException {
    return error instanceof AiProxyException
      ? error
      : mapTransportError(error);
  }

  private labelForName(name: string): string {
    const labels: Record<string, string> = {
      get_ledger_context: '正在读取账本信息…',
      get_statistics_overview: '正在查询收支统计…',
      get_category_breakdown: '正在查询分类统计…',
      get_trend: '正在查询收支趋势…',
      search_transactions: '正在查找账单…',
      get_transaction: '正在读取账单详情…',
      resolve_ledger_names: '正在核对账本名称…',
    };
    return labels[name] ?? '正在执行查询…';
  }

  private logOutcome(
    route: 'chat',
    startedAt: number,
    code: number,
    toolCalls: number,
  ): void {
    this.logger.log(
      `ai.request route=${route} mode=ledger code=${code} toolCalls=${toolCalls} durationMs=${Date.now() - startedAt}`,
    );
  }
}

function isJsonContentType(value: string | string[] | undefined): boolean {
  const header = headerValue(value);
  return typeof header === 'string' && header.toLowerCase().includes('application/json');
}

function dedupeCitations(citations: AiCitation[], max: number): void {
  const seen = new Set<string>();
  const unique: AiCitation[] = [];
  for (const citation of citations) {
    const key = `${citation.ledgerId}|${citation.target}|${JSON.stringify(citation.filters)}|${citation.transactionId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(citation);
    if (unique.length >= max) break;
  }
  citations.splice(0, citations.length, ...unique);
}
