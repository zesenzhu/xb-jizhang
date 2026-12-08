/**
 * AI 助手本地数据读写。
 *
 * 只允许通过这里访问 `ai-settings` / `ai-consent` / `ai-sessions` / `ai-messages`；
 * 页面和 Hook 不直接操作 IndexedDB。所有记录按 userId 隔离，退出登录或切换账号时清理。
 */

import { getLocalDatabase } from '@/lib/offline/storage';
import type {
  AiConsentRecord,
  AiMessageRecord,
  AiSessionRecord,
  AiSettingsRecord,
  AiSummary,
} from '@/lib/offline/ai-storage-types';

/**
 * 会话本地键：userId + sessionId。
 * 同一设备上的不同账号、不同会话必须互不覆盖。
 */
export function aiSessionStorageKey(userId: string, sessionId: string): string {
  return `${userId}:${sessionId}`;
}

/**
 * 消息本地键：userId + sessionId + messageId。
 * 删除会话时按该前缀和索引批量清理。
 */
export function aiMessageStorageKey(
  userId: string,
  sessionId: string,
  messageId: string,
): string {
  return `${userId}:${sessionId}:${messageId}`;
}

/**
 * 生成本地会话/消息 ID；优先 UUID，非安全上下文回退到时间戳 + 随机串。
 */
function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * 读取当前用户的生效配置；没有配置时返回 null。
 * 调用方不得把返回值中的 Key 写入全局 store。
 */
export async function getAiSettings(userId: string): Promise<AiSettingsRecord | null> {
  const database = await getLocalDatabase();
  return (await database.get('ai-settings', userId)) ?? null;
}

/**
 * 写入生效配置。
 * 只有“保存并测试”成功后才调用，失败不能覆盖旧配置。
 */
export async function saveAiSettings(record: AiSettingsRecord): Promise<void> {
  const database = await getLocalDatabase();
  await database.put('ai-settings', record);
}

/**
 * 删除当前用户的生效配置；历史是否删除由 clearAiDeviceData 决定。
 */
export async function deleteAiSettings(userId: string): Promise<void> {
  const database = await getLocalDatabase();
  await database.delete('ai-settings', userId);
}

/**
 * 读取当前用户的隐私同意记录；退出登录不删除。
 */
export async function getAiConsent(userId: string): Promise<AiConsentRecord | null> {
  const database = await getLocalDatabase();
  return (await database.get('ai-consent', userId)) ?? null;
}

/**
 * 保存同意记录（按 userId + 说明版本）。
 * 版本升级后旧记录仍保留，但 hasValidConsent 会判定为未同意。
 */
export async function saveAiConsent(record: AiConsentRecord): Promise<void> {
  const database = await getLocalDatabase();
  await database.put('ai-consent', record);
}

/**
 * 列出当前用户的会话，按最近更新时间倒序。
 * 最多 50 条；排序在内存中完成，避免复合索引方向差异。
 */
export async function listAiSessions(userId: string): Promise<AiSessionRecord[]> {
  const database = await getLocalDatabase();
  const sessions = await database.getAll('ai-sessions');
  return sessions
    .filter((session) => session.userId === userId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

/**
 * 创建会话的输入；标题缺省时用“新对话”，用户发送第一条消息后再更新。
 */
export interface CreateAiSessionInput {
  userId: string;
  model: string;
  title?: string;
  ledgerId?: string | null;
  ledgerName?: string | null;
  ledgerRole?: 'OWNER' | 'EDITOR' | 'VIEWER' | null;
}

/**
 * 创建空会话并立即落库。
 * 会话 ID 由本地生成，发送第一条消息时才更新标题和消息数。
 */
export async function createAiSession(input: CreateAiSessionInput): Promise<AiSessionRecord> {
  const database = await getLocalDatabase();
  const now = new Date().toISOString();
  const sessionId = createId();
  const record: AiSessionRecord = {
    key: aiSessionStorageKey(input.userId, sessionId),
    userId: input.userId,
    sessionId,
    title: input.title?.trim() || '新对话',
    model: input.model,
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
    ledgerId: input.ledgerId ?? null,
    ledgerName: input.ledgerName ?? null,
    ledgerRole: input.ledgerRole ?? null,
  };
  await database.put('ai-sessions', record);
  return record;
}

/**
 * 更新会话元数据（标题、消息数、模型、更新时间）。
 * 会话不存在时抛错，避免写入孤儿消息。
 */
export async function updateAiSession(
  sessionKey: string,
  patch: Partial<Omit<AiSessionRecord, 'key' | 'userId' | 'sessionId'>>,
): Promise<AiSessionRecord> {
  const database = await getLocalDatabase();
  const current = await database.get('ai-sessions', sessionKey);
  if (!current) throw new Error('本地会话不存在');
  const next: AiSessionRecord = {
    ...current,
    ...patch,
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
  };
  await database.put('ai-sessions', next);
  return next;
}

/**
 * 删除单个会话及其全部消息。
 * 在同一事务中先按 userId+sessionId 索引删消息，再删会话，避免残留。
 */
export async function deleteAiSession(userId: string, sessionId: string): Promise<void> {
  const database = await getLocalDatabase();
  const transaction = database.transaction(['ai-sessions', 'ai-messages'], 'readwrite');
  const messages = await transaction
    .objectStore('ai-messages')
    .index('by-user-session')
    .getAll([userId, sessionId]);
  for (const message of messages) {
    transaction.objectStore('ai-messages').delete(message.key);
  }
  transaction.objectStore('ai-sessions').delete(aiSessionStorageKey(userId, sessionId));
  await transaction.done;
}

/**
 * 清空当前用户的全部会话与消息；配置和同意记录不受影响。
 */
/**
 * 删除从 minSeq（含）开始的会话消息。
 * 编辑用户消息或重新生成时，用它清掉将被替换的后续消息，避免旧回复残留在 IndexedDB。
 */
export async function deleteAiMessagesFrom(
  userId: string,
  sessionId: string,
  minSeq: number,
): Promise<void> {
  const database = await getLocalDatabase();
  const transaction = database.transaction('ai-messages', 'readwrite');
  const messages = await transaction.store.index('by-user-session').getAll([userId, sessionId]);
  for (const message of messages) {
    if (message.seq >= minSeq) transaction.store.delete(message.key);
  }
  await transaction.done;
}

export async function clearAiHistory(userId: string): Promise<void> {
  const database = await getLocalDatabase();
  const sessions = await listAiSessions(userId);
  for (const session of sessions) {
    await deleteAiSession(userId, session.sessionId);
  }
}

/**
 * 写入或覆盖单条消息。
 * 流式过程中会重复写同一条助手消息，因此使用 put 而不是 add。
 */
export async function saveAiMessage(
  input: Omit<AiMessageRecord, 'key'>,
): Promise<AiMessageRecord> {
  const database = await getLocalDatabase();
  const record: AiMessageRecord = {
    ...input,
    key: aiMessageStorageKey(input.userId, input.sessionId, input.messageId),
  };
  await database.put('ai-messages', record);
  return record;
}

/**
 * 按会话读取消息并按 seq 升序返回。
 * seq 由持久化层按数组顺序生成，避免同一毫秒内时间排序不稳定。
 */
export async function listAiMessages(
  userId: string,
  sessionId: string,
): Promise<AiMessageRecord[]> {
  const database = await getLocalDatabase();
  const messages = await database
    .transaction('ai-messages', 'readonly')
    .objectStore('ai-messages')
    .index('by-user-session')
    .getAll([userId, sessionId]);
  return messages.sort((left, right) => left.seq - right.seq);
}

/** 摘要只给导航和助手页用；刻意不返回 apiKey。 */
/**
 * 读取导航需要的轻量摘要。
 * 只返回启用状态、是否有配置、模型名和同意结果，刻意不返回 apiKey。
 */
export async function loadAiSummary(
  userId: string,
  consentVersion: string,
  ledgerConsentVersion: string,
): Promise<AiSummary> {
  const [settings, consent] = await Promise.all([getAiSettings(userId), getAiConsent(userId)]);
  return {
    enabled: settings?.enabled ?? false,
    hasConfig: settings !== null && settings.baseUrl.length > 0 && settings.model.length > 0,
    model: settings?.model ?? null,
    consentAgreed: consent?.version === consentVersion,
    dataAccessEnabled: settings?.dataAccessEnabled ?? false,
    includeNotes: settings?.includeNotes ?? false,
    ledgerConsentAgreed: consent?.ledgerVersion === ledgerConsentVersion,
  };
}

/**
 * 清除设备数据的范围：配置总是删除，历史按用户选择删除；同意记录始终保留。
 */
export interface ClearAiDeviceDataOptions {
  includeHistory: boolean;
}

/** 退出登录/切换账号：删除配置；按配置删除历史；同意记录保留。 */
/**
 * 退出登录/删除配置时清理设备数据。
 * includeHistory=false 时只删配置，保留历史供重新配置后查看。
 */
export async function clearAiDeviceData(
  userId: string,
  options: ClearAiDeviceDataOptions,
): Promise<void> {
  await deleteAiSettings(userId);
  if (options.includeHistory) {
    await clearAiHistory(userId);
  }
}
