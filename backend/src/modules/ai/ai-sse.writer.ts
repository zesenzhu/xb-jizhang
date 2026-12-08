import { Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { AI_SSE_EVENT } from './ai.constants';
import { AiProxyException, AiTransportError } from './ai.errors';

/**
 * SSE 响应写入器。
 *
 * 统一响应头、命名事件、错误事件和背压处理，避免通用对话与账本工具循环各写一套。
 */
@Injectable()
export class AiSseWriter {
  /** 写 SSE 固定响应头，调用后不能再修改 HTTP 状态码。 */
  writeHeaders(res: Response): void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
  }

  /** 写一个命名事件；data 必须是 JSON 可序列化对象。 */
  async writeEvent(res: Response, event: string, data: unknown): Promise<void> {
    await this.writeRaw(res, `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  /** 写流中错误事件；客户端已断开时静默结束。 */
  async writeError(res: Response, error: AiProxyException): Promise<void> {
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
      await this.writeEvent(res, AI_SSE_EVENT.ERROR, data);
    } catch {
      // 客户端已断开时无法再写错误事件，保留已生成内容即可。
    }
  }

  /** 写入原始分片；res.write 返回 false 时等待 drain，关闭时中止。 */
  async writeRaw(res: Response, chunk: string): Promise<void> {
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
}
