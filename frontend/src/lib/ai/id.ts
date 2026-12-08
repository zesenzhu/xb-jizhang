/** 客户端消息 ID；浏览器支持时使用 UUID，测试/HMR 环境回退到时间戳。 */
/**
 * 生成消息 ID。
 * 优先用 crypto.randomUUID；非安全上下文或测试环境回退到时间戳 + 随机串。
 */
export function createAiMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
