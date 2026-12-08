import { AiConfig } from './ai.config';
import { AI_ERROR_CODES } from './ai.constants';
import { AiProxyException } from './ai.errors';
import { AiRateLimitService } from './ai-rate-limit.service';

function configWith(limit: number): AiConfig {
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
      chatPerMinute: limit,
      modelsPerMinute: limit,
      testPerMinute: limit,
    },
  } as unknown as AiConfig;
}

describe('AiRateLimitService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('给定同一用户达到上限，当再次请求，则返回 42901 和等待时间', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const service = new AiRateLimitService(configWith(2));

    service.consume('user-1', 'models');
    service.consume('user-1', 'models');

    try {
      service.consume('user-1', 'models');
      throw new Error('expected rate limit');
    } catch (error) {
      expect(error).toBeInstanceOf(AiProxyException);
      expect(error).toMatchObject({ code: AI_ERROR_CODES.RATE_LIMITED });
      expect((error as AiProxyException).data?.retryAfterSeconds).toBe(60);
    }
  });

  it('给定窗口已过，当再次请求，则重新放行', () => {
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);
    const service = new AiRateLimitService(configWith(1));

    service.consume('user-1', 'chat');
    now.mockReturnValue(1_061_000);
    expect(() => service.consume('user-1', 'chat')).not.toThrow();
  });

  it('给定不同用户或不同接口，当计数，则互不影响', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const service = new AiRateLimitService(configWith(1));

    service.consume('user-1', 'chat');
    expect(() => service.consume('user-2', 'chat')).not.toThrow();
    expect(() => service.consume('user-1', 'models')).not.toThrow();
  });
});
