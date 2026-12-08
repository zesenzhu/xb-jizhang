import { ConfigService } from '@nestjs/config';
import { AiConfig } from './ai.config';

function configFrom(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('AiConfig', () => {
  it('给定未配置，当初始化，则使用安全默认值', () => {
    const config = new AiConfig(configFrom({ NODE_ENV: 'development' }));
    expect(config.enabled).toBe(true);
    expect(config.allowInsecureLocalhost).toBe(false);
    expect(config.allowProxyFakeIps).toBe(true);
    expect(config.connectTimeoutMs).toBe(15_000);
    expect(config.firstByteTimeoutMs).toBe(60_000);
    expect(config.idleTimeoutMs).toBe(60_000);
    expect(config.totalTimeoutMs).toBe(600_000);
    expect(config.testTimeoutMs).toBe(20_000);
    expect(config.rateLimit).toEqual({
      chatPerMinute: 20,
      modelsPerMinute: 30,
      testPerMinute: 20,
      toolCallsPerMinute: 60,
    });
  });

  it('给定开发环境显式允许本机 HTTP，当初始化，则生效', () => {
    const config = new AiConfig(
      configFrom({
        NODE_ENV: 'development',
        AI_ALLOW_INSECURE_LOCALHOST: 'true',
      }),
    );
    expect(config.allowInsecureLocalhost).toBe(true);
  });

  it('给定生产环境误开 fake-IP，当初始化，则强制关闭', () => {
    const config = new AiConfig(
      configFrom({
        NODE_ENV: 'production',
        AI_ALLOW_PROXY_FAKE_IPS: 'true',
      }),
    );
    expect(config.allowProxyFakeIps).toBe(false);
  });

  it('给定生产环境误开本机 HTTP，当初始化，则强制不生效', () => {
    const config = new AiConfig(
      configFrom({
        NODE_ENV: 'production',
        AI_ALLOW_INSECURE_LOCALHOST: 'true',
      }),
    );
    expect(config.allowInsecureLocalhost).toBe(false);
    expect(config.allowProxyFakeIps).toBe(false);
  });

  it('给定非法整数配置，当初始化，则抛出错误', () => {
    expect(
      () =>
        new AiConfig(
          configFrom({ NODE_ENV: 'development', AI_CONNECT_TIMEOUT_MS: 'abc' }),
        ),
    ).toThrow('AI_CONNECT_TIMEOUT_MS');
  });

  it('给定非法布尔配置，当初始化，则抛出错误', () => {
    expect(
      () =>
        new AiConfig(
          configFrom({ NODE_ENV: 'development', AI_PROXY_ENABLED: 'maybe' }),
        ),
    ).toThrow('AI_PROXY_ENABLED');
  });
});
