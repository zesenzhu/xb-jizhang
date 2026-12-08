import { Injectable } from '@nestjs/common';
import { AiConfig } from './ai.config';
import {
  AI_ERROR_CODES,
  AI_RATE_LIMIT_WINDOW_MS,
} from './ai.constants';
import { createAiError } from './ai.errors';
import type { AiRateLimitBucket } from './ai.types';

/** 单个“用户 + 接口”桶的固定窗口计数。 */
interface WindowCounter {
  windowStart: number;
  count: number;
}

/**
 * 单用户固定窗口限流。
 *
 * 只保存在进程内存：当前部署为单后端实例，避免为限流引入 Redis 或数据库；
 * 水平扩展前必须改为共享存储，否则每个实例会各自放行。
 */
@Injectable()
export class AiRateLimitService {
  private readonly buckets = new Map<string, WindowCounter>();

  constructor(private readonly config: AiConfig) {}

  /**
   * 消费一次配额。
   *
   * 窗口过期后自动重置；超限抛出 42901，并携带前端可展示的等待秒数。
   */
  consume(userId: string, bucket: AiRateLimitBucket): void {
    const limit = this.limitFor(bucket);
    const now = Date.now();
    const key = `${userId}:${bucket}`;
    const current = this.buckets.get(key);

    // 固定窗口不追求精确平滑，只保证单用户不会在短时间内无限调用上游。
    if (!current || now - current.windowStart >= AI_RATE_LIMIT_WINDOW_MS) {
      this.buckets.set(key, { windowStart: now, count: 1 });
      this.prune(now);
      return;
    }

    if (current.count >= limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil(
          (current.windowStart + AI_RATE_LIMIT_WINDOW_MS - now) / 1000,
        ),
      );
      throw createAiError(AI_ERROR_CODES.RATE_LIMITED, {
        data: { retryAfterSeconds },
      });
    }

    current.count += 1;
  }

  /** 从配置取当前桶的每分钟上限；三个桶独立，避免测试连接挤占对话额度。 */
  private limitFor(bucket: AiRateLimitBucket): number {
    switch (bucket) {
      case 'models':
        return this.config.rateLimit.modelsPerMinute;
      case 'test':
        return this.config.rateLimit.testPerMinute;
      case 'chat':
        return this.config.rateLimit.chatPerMinute;
      case 'tools':
        return this.config.rateLimit.toolCallsPerMinute;
    }
  }

  /** 惰性清理：只在桶数量超过阈值时扫描，避免每次请求都遍历全表。 */
  private prune(now: number): void {
    if (this.buckets.size <= 10_000) return;
    for (const [key, counter] of this.buckets) {
      if (now - counter.windowStart >= AI_RATE_LIMIT_WINDOW_MS) {
        this.buckets.delete(key);
      }
    }
  }
}
