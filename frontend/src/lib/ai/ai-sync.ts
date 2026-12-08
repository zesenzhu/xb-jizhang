/**
 * 跨标签页的 AI 配置变更通知。
 *
 * IndexedDB 不提供跨标签页事件；设置页保存配置/开关/同意后广播一次，
 * 其他标签页收到后重新读取摘要，导航与助手页即时更新。
 * 浏览器不支持 BroadcastChannel 时由调用方回退到 focus 事件重读。
 */

export type AiSyncChangeType = 'config-changed' | 'consent-changed';

interface AiSyncMessage {
  type: AiSyncChangeType;
  userId: string;
}

const CHANNEL_NAME = 'xiaobao-ai-sync';

function isAiSyncMessage(value: unknown): value is AiSyncMessage {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.type === 'config-changed' || candidate.type === 'consent-changed') &&
    typeof candidate.userId === 'string'
  );
}

export function notifyAiChanged(userId: string, type: AiSyncChangeType = 'config-changed'): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage({ type, userId } satisfies AiSyncMessage);
  channel.close();
}

export function subscribeAiChanged(userId: string, listener: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (isAiSyncMessage(event.data) && event.data.userId === userId) listener();
  };
  return () => channel.close();
}
