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

export function aiSessionStorageKey(userId: string, sessionId: string): string {
  return `${userId}:${sessionId}`;
}

export function aiMessageStorageKey(
  userId: string,
  sessionId: string,
  messageId: string,
): string {
  return `${userId}:${sessionId}:${messageId}`;
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function getAiSettings(userId: string): Promise<AiSettingsRecord | null> {
  const database = await getLocalDatabase();
  return (await database.get('ai-settings', userId)) ?? null;
}

export async function saveAiSettings(record: AiSettingsRecord): Promise<void> {
  const database = await getLocalDatabase();
  await database.put('ai-settings', record);
}

export async function deleteAiSettings(userId: string): Promise<void> {
  const database = await getLocalDatabase();
  await database.delete('ai-settings', userId);
}

export async function getAiConsent(userId: string): Promise<AiConsentRecord | null> {
  const database = await getLocalDatabase();
  return (await database.get('ai-consent', userId)) ?? null;
}

export async function saveAiConsent(record: AiConsentRecord): Promise<void> {
  const database = await getLocalDatabase();
  await database.put('ai-consent', record);
}

export async function listAiSessions(userId: string): Promise<AiSessionRecord[]> {
  const database = await getLocalDatabase();
  const sessions = await database.getAll('ai-sessions');
  return sessions
    .filter((session) => session.userId === userId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export interface CreateAiSessionInput {
  userId: string;
  model: string;
  title?: string;
}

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
  };
  await database.put('ai-sessions', record);
  return record;
}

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

export async function clearAiHistory(userId: string): Promise<void> {
  const database = await getLocalDatabase();
  const sessions = await listAiSessions(userId);
  for (const session of sessions) {
    await deleteAiSession(userId, session.sessionId);
  }
}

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
export async function loadAiSummary(userId: string, consentVersion: string): Promise<AiSummary> {
  const [settings, consent] = await Promise.all([getAiSettings(userId), getAiConsent(userId)]);
  return {
    enabled: settings?.enabled ?? false,
    hasConfig: settings !== null && settings.baseUrl.length > 0 && settings.model.length > 0,
    model: settings?.model ?? null,
    consentAgreed: consent?.version === consentVersion,
  };
}

export interface ClearAiDeviceDataOptions {
  includeHistory: boolean;
}

/** 退出登录/切换账号：删除配置；按配置删除历史；同意记录保留。 */
export async function clearAiDeviceData(
  userId: string,
  options: ClearAiDeviceDataOptions,
): Promise<void> {
  await deleteAiSettings(userId);
  if (options.includeHistory) {
    await clearAiHistory(userId);
  }
}
