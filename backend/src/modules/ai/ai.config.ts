import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** 解析布尔环境变量；空值用默认值，非法值直接抛错而不是静默按 false。 */
function readBoolean(
  config: ConfigService,
  key: string,
  fallback: boolean,
): boolean {
  const raw = config.get<string | boolean>(key);
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  const normalized = raw.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  throw new Error(`AI 配置 ${key} 必须是布尔值`);
}

/** 解析有范围的整数环境变量；非法值让应用启动失败，避免线上使用 0 超时。 */
function readPositiveInt(
  config: ConfigService,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = config.get<string | number>(key);
  if (raw === undefined || raw === null || raw === '') return fallback;
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`AI 配置 ${key} 必须是 ${min}–${max} 的整数`);
  }
  return value;
}

/**
 * AI 转发的类型化配置。
 *
 * 启动时校验数值范围；非法配置直接导致应用启动失败，避免线上静默使用 0 超时或无限大小。
 */
@Injectable()
export class AiConfig {
  readonly enabled: boolean;
  readonly allowInsecureLocalhost: boolean;
  readonly allowProxyFakeIps: boolean;
  readonly connectTimeoutMs: number;
  readonly firstByteTimeoutMs: number;
  readonly idleTimeoutMs: number;
  readonly totalTimeoutMs: number;
  readonly testTimeoutMs: number;
  readonly modelsMaxBytes: number;
  readonly testMaxBytes: number;
  readonly chatMaxBytes: number;
  readonly sseEventMaxBytes: number;
  readonly heartbeatMs: number;
  readonly toolMaxCalls: number;
  readonly toolMaxRounds: number;
  readonly toolMaxResultBytes: number;
  readonly toolTimeoutMs: number;
  readonly toolRateLimitPerMinute: number;
  readonly toolSearchLimit: number;
  readonly toolMaxCitations: number;
  readonly toolMaxPoints: number;
  readonly rateLimit: {
    readonly chatPerMinute: number;
    readonly modelsPerMinute: number;
    readonly testPerMinute: number;
    readonly toolCallsPerMinute: number;
  };

  constructor(config: ConfigService) {
    const nodeEnv = config.get<string>('NODE_ENV') ?? process.env.NODE_ENV ?? 'development';
    this.enabled = readBoolean(config, 'AI_PROXY_ENABLED', true);
    // localhost HTTP 只允许在非生产环境显式开启；生产即使误配也不会生效。
    this.allowInsecureLocalhost =
      nodeEnv !== 'production' &&
      readBoolean(config, 'AI_ALLOW_INSECURE_LOCALHOST', false);
    // 本机代理（Clash/Surge）会把域名解析到 198.18.0.0/15；仅开发环境放行。
    this.allowProxyFakeIps =
      nodeEnv !== 'production' &&
      readBoolean(config, 'AI_ALLOW_PROXY_FAKE_IPS', true);
    this.connectTimeoutMs = readPositiveInt(config, 'AI_CONNECT_TIMEOUT_MS', 15_000, 1_000, 120_000);
    this.firstByteTimeoutMs = readPositiveInt(config, 'AI_FIRST_BYTE_TIMEOUT_MS', 60_000, 1_000, 300_000);
    this.idleTimeoutMs = readPositiveInt(config, 'AI_IDLE_TIMEOUT_MS', 60_000, 1_000, 300_000);
    this.totalTimeoutMs = readPositiveInt(config, 'AI_TOTAL_TIMEOUT_MS', 600_000, 10_000, 3_600_000);
    this.testTimeoutMs = readPositiveInt(config, 'AI_TEST_TIMEOUT_MS', 20_000, 1_000, 300_000);
    this.modelsMaxBytes = readPositiveInt(config, 'AI_MODELS_MAX_BYTES', 1_048_576, 1_024, 16_777_216);
    this.testMaxBytes = readPositiveInt(config, 'AI_TEST_MAX_BYTES', 262_144, 1_024, 16_777_216);
    this.chatMaxBytes = readPositiveInt(config, 'AI_CHAT_MAX_BYTES', 4_194_304, 1_024, 67_108_864);
    this.sseEventMaxBytes = readPositiveInt(config, 'AI_SSE_EVENT_MAX_BYTES', 1_048_576, 1_024, 16_777_216);
    this.heartbeatMs = readPositiveInt(config, 'AI_SSE_HEARTBEAT_MS', 15_000, 1_000, 60_000);
    this.toolMaxCalls = readPositiveInt(config, 'AI_TOOL_MAX_CALLS', 6, 1, 20);
    this.toolMaxRounds = readPositiveInt(config, 'AI_TOOL_MAX_ROUNDS', 3, 1, 10);
    this.toolMaxResultBytes = readPositiveInt(config, 'AI_TOOL_MAX_RESULT_BYTES', 32_768, 1_024, 1_048_576);
    this.toolTimeoutMs = readPositiveInt(config, 'AI_TOOL_TIMEOUT_MS', 8_000, 500, 120_000);
    this.toolRateLimitPerMinute = readPositiveInt(config, 'AI_TOOL_RATE_LIMIT_PER_MINUTE', 60, 1, 1_000);
    this.toolSearchLimit = readPositiveInt(config, 'AI_TOOL_SEARCH_LIMIT', 20, 1, 50);
    this.toolMaxCitations = readPositiveInt(config, 'AI_TOOL_MAX_CITATIONS', 10, 1, 50);
    this.toolMaxPoints = readPositiveInt(config, 'AI_TOOL_MAX_POINTS', 60, 1, 200);
    // 三个接口独立限额；对话最贵，模型列表可稍宽松。
    this.rateLimit = {
      chatPerMinute: readPositiveInt(config, 'AI_RATE_LIMIT_CHAT_PER_MINUTE', 20, 1, 1_000),
      modelsPerMinute: readPositiveInt(config, 'AI_RATE_LIMIT_MODELS_PER_MINUTE', 30, 1, 1_000),
      testPerMinute: readPositiveInt(config, 'AI_RATE_LIMIT_TEST_PER_MINUTE', 20, 1, 1_000),
      toolCallsPerMinute: readPositiveInt(config, 'AI_TOOL_RATE_LIMIT_PER_MINUTE', 60, 1, 1_000),
    };
  }
}
