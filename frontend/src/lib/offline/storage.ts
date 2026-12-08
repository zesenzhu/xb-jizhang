import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  NoteSuggestionQuery,
  NoteSuggestionsResponse,
  TransactionListResponse,
  TransactionSummary,
} from '@/lib/api/transaction-types';
import type {
  AttachmentBlobCacheRecord,
  AvatarBlobCacheRecord,
  CacheMetadataRecord,
  LocalCacheStats,
  OfflineAttachmentRecord,
  OfflineAttachmentSummaryRecord,
  OfflineTransactionRecord,
  QuerySnapshotKind,
  QuerySnapshotRecord,
} from './storage-types';

import type {
  AiConsentRecord,
  AiMessageRecord,
  AiSessionRecord,
  AiSettingsRecord,
} from './ai-storage-types';

const DATABASE_NAME = 'xiaobao-jizhang-local';
/** v3：新增 AI 配置、同意、会话和消息仓库；既有仓库结构不变。 */
const DATABASE_VERSION = 3;
export const IMAGE_CACHE_LIMIT_BYTES = 100 * 1024 * 1024;
export const TRANSACTION_SNAPSHOT_LIMIT = 500;

export function attachmentCacheKey(userId: string, ledgerId: string, attachmentId: string): string {
  return `${userId}:ledger:${ledgerId}:attachment:${attachmentId}`;
}

export function avatarCacheKey(
  userId: string,
  context: 'own' | `ledger:${string}`,
  targetUserId: string,
  version: string,
  size: 'thumbnail' | 'original',
): string {
  return `${userId}:avatar:${context}:target:${targetUserId}:version:${version}:size:${size}`;
}

interface OfflineDatabase extends DBSchema {
  'transaction-outbox': {
    key: string;
    value: OfflineTransactionRecord;
    indexes: {
      'by-user': string;
      'by-user-ledger': [string, string];
    };
  };
  'attachment-outbox': {
    key: string;
    value: OfflineAttachmentRecord;
    indexes: {
      'by-user': string;
      'by-transaction': [string, string];
    };
  };
  'query-snapshots': {
    key: string;
    value: QuerySnapshotRecord;
    indexes: {
      'by-user': string;
      'by-user-ledger': [string, string];
    };
  };
  'transaction-details': {
    key: string;
    value: QuerySnapshotRecord;
    indexes: {
      'by-user': string;
    };
  };
  'attachment-summaries': {
    key: string;
    value: OfflineAttachmentSummaryRecord;
    indexes: {
      'by-user': string;
      'by-attachment': [string, string];
    };
  };
  'attachment-blobs': {
    key: string;
    value: AttachmentBlobCacheRecord;
    indexes: {
      'by-user': string;
      'by-last-accessed': string;
    };
  };
  'avatar-blobs': {
    key: string;
    value: AvatarBlobCacheRecord;
    indexes: {
      'by-user': string;
      'by-last-accessed': string;
    };
  };
  'cache-metadata': {
    key: string;
    value: CacheMetadataRecord;
    indexes: {
      'by-user': string;
    };
  };
  // 第七期 AI：配置、同意、会话、消息四个仓库；只新增，不改既有仓库结构。
  'ai-settings': {
    key: string;
    value: AiSettingsRecord;
  };
  'ai-consent': {
    key: string;
    value: AiConsentRecord;
  };
  'ai-sessions': {
    key: string;
    value: AiSessionRecord;
    indexes: {
      'by-user-updated': [string, string];
    };
  };
  'ai-messages': {
    key: string;
    value: AiMessageRecord;
    indexes: {
      'by-user-session': [string, string];
    };
  };
}

type OfflineStoreName =
  | 'transaction-outbox'
  | 'attachment-outbox'
  | 'query-snapshots'
  | 'transaction-details'
  | 'attachment-summaries'
  | 'attachment-blobs'
  | 'avatar-blobs'
  | 'cache-metadata';

let databasePromise: Promise<IDBPDatabase<OfflineDatabase>> | null = null;

function getDatabase(): Promise<IDBPDatabase<OfflineDatabase>> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('本地缓存只能在浏览器中使用'));
  }
  databasePromise ??= openDB<OfflineDatabase>(DATABASE_NAME, DATABASE_VERSION, {
    upgrade(database) {
      if (!database.objectStoreNames.contains('transaction-outbox')) {
        const store = database.createObjectStore('transaction-outbox', { keyPath: 'localId' });
        store.createIndex('by-user', 'userId');
        store.createIndex('by-user-ledger', ['userId', 'ledgerId']);
      }
      if (!database.objectStoreNames.contains('attachment-outbox')) {
        const store = database.createObjectStore('attachment-outbox', { keyPath: 'localId' });
        store.createIndex('by-user', 'userId');
        store.createIndex('by-transaction', ['userId', 'transactionLocalId']);
      }
      if (!database.objectStoreNames.contains('query-snapshots')) {
        const store = database.createObjectStore('query-snapshots', { keyPath: 'cacheKey' });
        store.createIndex('by-user', 'userId');
        store.createIndex('by-user-ledger', ['userId', 'ledgerId']);
      }
      if (!database.objectStoreNames.contains('transaction-details')) {
        const store = database.createObjectStore('transaction-details', { keyPath: 'cacheKey' });
        store.createIndex('by-user', 'userId');
      }
      if (!database.objectStoreNames.contains('attachment-summaries')) {
        const store = database.createObjectStore('attachment-summaries', { keyPath: 'cacheKey' });
        store.createIndex('by-user', 'userId');
        store.createIndex('by-attachment', ['userId', 'attachmentId']);
      }
      if (!database.objectStoreNames.contains('attachment-blobs')) {
        const store = database.createObjectStore('attachment-blobs', { keyPath: 'cacheKey' });
        store.createIndex('by-user', 'userId');
        store.createIndex('by-last-accessed', 'lastAccessedAt');
      }
      if (!database.objectStoreNames.contains('avatar-blobs')) {
        const store = database.createObjectStore('avatar-blobs', { keyPath: 'cacheKey' });
        store.createIndex('by-user', 'userId');
        store.createIndex('by-last-accessed', 'lastAccessedAt');
      }
      if (!database.objectStoreNames.contains('cache-metadata')) {
        const store = database.createObjectStore('cache-metadata', { keyPath: 'cacheKey' });
        store.createIndex('by-user', 'userId');
      }
      // 第七期 AI 仓库：只做增量创建，旧版本数据库升级时不影响既有数据。
      if (!database.objectStoreNames.contains('ai-settings')) {
        database.createObjectStore('ai-settings', { keyPath: 'userId' });
      }
      if (!database.objectStoreNames.contains('ai-consent')) {
        database.createObjectStore('ai-consent', { keyPath: 'userId' });
      }
      if (!database.objectStoreNames.contains('ai-sessions')) {
        const store = database.createObjectStore('ai-sessions', { keyPath: 'key' });
        store.createIndex('by-user-updated', ['userId', 'updatedAt']);
      }
      if (!database.objectStoreNames.contains('ai-messages')) {
        const store = database.createObjectStore('ai-messages', { keyPath: 'key' });
        store.createIndex('by-user-session', ['userId', 'sessionId']);
      }
    },
  });
  return databasePromise;
}

/** 仅供同级存储模块复用；页面、Hook 和 API 层不得直接调用。 */
/**
 * 供同级存储模块复用（AI 存储），页面、Hook 和 API 层不得直接调用。
 * 统一从这里拿连接，保证只有一处 IndexedDB 初始化与迁移。
 */
export function getLocalDatabase(): Promise<IDBPDatabase<OfflineDatabase>> {
  return getDatabase();
}

function snapshotKey(userId: string, ledgerId: string, kind: QuerySnapshotKind): string {
  return `${userId}:ledger:${ledgerId}:${kind}`;
}

function noteSuggestionSnapshotKey(
  userId: string,
  ledgerId: string,
  query: Pick<NoteSuggestionQuery, 'type' | 'categoryId' | 'limit'>,
): string {
  return `${userId}:ledger:${ledgerId}:note-suggestions:${query.type ?? 'ALL'}:${query.categoryId ?? 'NONE'}:${query.limit ?? 10}`;
}

function userCacheKey(userId: string, namespace: string): string {
  return `${userId}:${namespace}`;
}

export async function enqueueOfflineTransaction(
  record: OfflineTransactionRecord,
  attachments: readonly OfflineAttachmentRecord[],
): Promise<void> {
  const database = await getDatabase();
  const transaction = database.transaction(['transaction-outbox', 'attachment-outbox'], 'readwrite');
  transaction.objectStore('transaction-outbox').put(record);
  for (const attachment of attachments) {
    transaction.objectStore('attachment-outbox').put(attachment);
  }
  await transaction.done;
}

export async function listOfflineTransactions(
  userId: string,
  ledgerId?: string,
): Promise<OfflineTransactionRecord[]> {
  const database = await getDatabase();
  const records = ledgerId
    ? await database.getAllFromIndex('transaction-outbox', 'by-user-ledger', [userId, ledgerId])
    : await database.getAllFromIndex('transaction-outbox', 'by-user', userId);
  return records.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

export async function listSyncableTransactions(userId: string): Promise<OfflineTransactionRecord[]> {
  const records = await listOfflineTransactions(userId);
  const syncable: OfflineTransactionRecord[] = [];
  for (const record of records) {
    if (record.status === 'PENDING' || record.status === 'FAILED') {
      syncable.push(record);
      continue;
    }
    if (record.status === 'SYNCING') {
      await updateOfflineTransaction(record.localId, { status: 'PENDING' });
      syncable.push({ ...record, status: 'PENDING' });
      continue;
    }
    if (record.status !== 'SYNCED') continue;
    const attachments = await listOfflineAttachments(userId, record.ledgerId, record.localId);
    if (attachments.some((attachment) => attachment.status !== 'ATTACHED')) syncable.push(record);
  }
  return syncable;
}

export async function updateOfflineTransaction(
  localId: string,
  patch: Partial<OfflineTransactionRecord>,
): Promise<OfflineTransactionRecord> {
  const database = await getDatabase();
  const current = await database.get('transaction-outbox', localId);
  if (!current) throw new Error('本地账单不存在');
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  await database.put('transaction-outbox', next);
  return next;
}

export async function listOfflineAttachments(
  userId: string,
  ledgerId?: string,
  transactionLocalId?: string,
): Promise<OfflineAttachmentRecord[]> {
  const database = await getDatabase();
  const records = transactionLocalId
    ? await database.getAllFromIndex('attachment-outbox', 'by-transaction', [userId, transactionLocalId])
    : await database.getAllFromIndex('attachment-outbox', 'by-user', userId);
  return records
    .filter((record) => ledgerId === undefined || record.ledgerId === ledgerId)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

export async function updateOfflineAttachment(
  localId: string,
  patch: Partial<OfflineAttachmentRecord>,
): Promise<OfflineAttachmentRecord> {
  const database = await getDatabase();
  const current = await database.get('attachment-outbox', localId);
  if (!current) throw new Error('本地附件不存在');
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  await database.put('attachment-outbox', next);
  return next;
}

export async function saveQuerySnapshot<T>(options: {
  userId: string;
  ledgerId: string;
  kind: QuerySnapshotKind;
  value: T;
  recordCount?: number;
}): Promise<void> {
  const database = await getDatabase();
  const record: QuerySnapshotRecord = {
    cacheKey: snapshotKey(options.userId, options.ledgerId, options.kind),
    userId: options.userId,
    ledgerId: options.ledgerId,
    kind: options.kind,
    value: options.value,
    recordCount: options.recordCount ?? 0,
    updatedAt: new Date().toISOString(),
  };
  await database.put('query-snapshots', record);
}

/** 按收支类型和分类隔离最近成功的备注候选，避免离线时串用其他上下文。 */
export async function saveNoteSuggestionsSnapshot(options: {
  userId: string;
  ledgerId: string;
  query: Pick<NoteSuggestionQuery, 'type' | 'categoryId' | 'limit'>;
  value: NoteSuggestionsResponse;
}): Promise<void> {
  const database = await getDatabase();
  const record: QuerySnapshotRecord = {
    cacheKey: noteSuggestionSnapshotKey(options.userId, options.ledgerId, options.query),
    userId: options.userId,
    ledgerId: options.ledgerId,
    kind: 'note-suggestions',
    value: options.value,
    recordCount: options.value.items.length,
    updatedAt: new Date().toISOString(),
  };
  await database.put('query-snapshots', record);
}

export async function readNoteSuggestionsSnapshot(
  userId: string,
  ledgerId: string,
  query: Pick<NoteSuggestionQuery, 'type' | 'categoryId' | 'limit'>,
): Promise<QuerySnapshotRecord | undefined> {
  const database = await getDatabase();
  return database.get(
    'query-snapshots',
    noteSuggestionSnapshotKey(userId, ledgerId, query),
  );
}

export async function saveRecentTransactionSnapshot(
  userId: string,
  ledgerId: string,
  response: TransactionListResponse,
): Promise<void> {
  const current = await readQuerySnapshot({
    userId,
    ledgerId,
    kind: 'transactions',
    guard: isTransactionListSnapshot,
  });
  const byId = new Map<string, TransactionSummary>();
  for (const item of current?.value.items ?? []) byId.set(item.id, item);
  for (const item of response.items) byId.set(item.id, item);
  const items = [...byId.values()]
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))
    .slice(0, TRANSACTION_SNAPSHOT_LIMIT);
  await saveQuerySnapshot({
    userId,
    ledgerId,
    kind: 'transactions',
    value: {
      items,
      total: items.length,
      page: 1,
      pageSize: TRANSACTION_SNAPSHOT_LIMIT,
      hasNextPage: false,
    },
    recordCount: items.length,
  });
}

export async function readRecentTransactionSnapshot(
  userId: string,
  ledgerId: string,
): Promise<{ value: TransactionListResponse; updatedAt: string } | null> {
  return readQuerySnapshot({
    userId,
    ledgerId,
    kind: 'transactions',
    guard: isTransactionListSnapshot,
  });
}

export async function readQuerySnapshot<T>(options: {
  userId: string;
  ledgerId: string;
  kind: QuerySnapshotKind;
  guard: (value: unknown) => value is T;
}): Promise<{ value: T; updatedAt: string } | null> {
  const database = await getDatabase();
  const record = await database.get(
    'query-snapshots',
    snapshotKey(options.userId, options.ledgerId, options.kind),
  );
  if (!record || !options.guard(record.value)) return null;
  return { value: record.value, updatedAt: record.updatedAt };
}

export async function saveAttachmentSummary(
  summary: OfflineAttachmentSummaryRecord,
): Promise<void> {
  const database = await getDatabase();
  await database.put('attachment-summaries', summary);
}

export async function deleteAttachmentCache(
  userId: string,
  ledgerId: string,
  attachmentId: string,
): Promise<void> {
  const database = await getDatabase();
  const cacheKey = attachmentCacheKey(userId, ledgerId, attachmentId);
  const transaction = database.transaction(['attachment-summaries', 'attachment-blobs'], 'readwrite');
  transaction.objectStore('attachment-summaries').delete(cacheKey);
  transaction.objectStore('attachment-blobs').delete(cacheKey);
  await transaction.done;
}

export async function saveAttachmentBlob(
  record: AttachmentBlobCacheRecord,
): Promise<void> {
  const database = await getDatabase();
  const current = await database.get('attachment-blobs', record.cacheKey);
  const currentTotal = await getImageBytes(database, record.userId);
  const remaining = Math.max(0, IMAGE_CACHE_LIMIT_BYTES - currentTotal + (current?.sizeBytes ?? 0));
  if (record.sizeBytes > remaining) {
    const candidates = [
      ...(await database.getAllFromIndex('attachment-blobs', 'by-user', record.userId)),
      ...(await database.getAllFromIndex('avatar-blobs', 'by-user', record.userId)),
    ]
      .filter((item) => item.cacheKey !== record.cacheKey)
      .sort((left, right) => left.lastAccessedAt.localeCompare(right.lastAccessedAt));
    let available = remaining;
    const transaction = database.transaction(['attachment-blobs', 'avatar-blobs'], 'readwrite');
    for (const candidate of candidates) {
      if (record.sizeBytes <= available) break;
      transaction.objectStore('attachment-blobs').delete(candidate.cacheKey);
      transaction.objectStore('avatar-blobs').delete(candidate.cacheKey);
      available += candidate.sizeBytes;
    }
    await transaction.done;
    if (record.sizeBytes > available) return;
  }
  await database.put('attachment-blobs', record);
}

/** 头像与账单图片共享 100 MB 上限，并按最近访问时间淘汰，避免头像缓存挤占离线账单图片。 */
export async function saveAvatarBlob(record: AvatarBlobCacheRecord): Promise<void> {
  const database = await getDatabase();
  const current = await database.get('avatar-blobs', record.cacheKey);
  const currentTotal = await getImageBytes(database, record.userId);
  const remaining = Math.max(0, IMAGE_CACHE_LIMIT_BYTES - currentTotal + (current?.sizeBytes ?? 0));
  if (record.sizeBytes > remaining) {
    const candidates = [
      ...(await database.getAllFromIndex('attachment-blobs', 'by-user', record.userId)),
      ...(await database.getAllFromIndex('avatar-blobs', 'by-user', record.userId)),
    ]
      .filter((item) => item.cacheKey !== record.cacheKey)
      .sort((left, right) => left.lastAccessedAt.localeCompare(right.lastAccessedAt));
    let available = remaining;
    const transaction = database.transaction(['attachment-blobs', 'avatar-blobs'], 'readwrite');
    for (const candidate of candidates) {
      if (record.sizeBytes <= available) break;
      transaction.objectStore('attachment-blobs').delete(candidate.cacheKey);
      transaction.objectStore('avatar-blobs').delete(candidate.cacheKey);
      available += candidate.sizeBytes;
    }
    await transaction.done;
    if (record.sizeBytes > available) return;
  }
  await database.put('avatar-blobs', record);
}

export async function readAttachmentBlob(
  userId: string,
  ledgerId: string,
  attachmentId: string,
): Promise<Blob | null> {
  const database = await getDatabase();
  const cacheKey = attachmentCacheKey(userId, ledgerId, attachmentId);
  const record = await database.get('attachment-blobs', cacheKey);
  if (!record) return null;
  await database.put('attachment-blobs', { ...record, lastAccessedAt: new Date().toISOString() });
  return record.blob;
}

export async function readAvatarBlob(
  userId: string,
  context: 'own' | `ledger:${string}`,
  targetUserId: string,
  version: string,
  size: 'thumbnail' | 'original',
): Promise<Blob | null> {
  const database = await getDatabase();
  const cacheKey = avatarCacheKey(userId, context, targetUserId, version, size);
  const record = await database.get('avatar-blobs', cacheKey);
  if (!record) return null;
  await database.put('avatar-blobs', { ...record, lastAccessedAt: new Date().toISOString() });
  return record.blob;
}

export async function deleteAvatarBlob(
  userId: string,
  context: 'own' | `ledger:${string}`,
  targetUserId: string,
  version: string,
  size?: 'thumbnail' | 'original',
): Promise<void> {
  const database = await getDatabase();
  const keys: string[] = [];
  if (size) {
    keys.push(avatarCacheKey(userId, context, targetUserId, version, size));
  } else {
    const records = await database.getAllFromIndex('avatar-blobs', 'by-user', userId);
    for (const record of records) {
      if (
        record.context === context &&
        record.targetUserId === targetUserId &&
        record.version === version
      ) {
        keys.push(record.cacheKey);
      }
    }
  }
  const transaction = database.transaction('avatar-blobs', 'readwrite');
  for (const key of keys) transaction.store.delete(key);
  await transaction.done;
}

async function getImageBytes(database: IDBPDatabase<OfflineDatabase>, userId: string): Promise<number> {
  const [attachments, avatars] = await Promise.all([
    database.getAllFromIndex('attachment-blobs', 'by-user', userId),
    database.getAllFromIndex('avatar-blobs', 'by-user', userId),
  ]);
  return [...attachments, ...avatars].reduce((total, record) => total + record.sizeBytes, 0);
}

export async function recordLastSync(userId: string, lastSyncAt: string): Promise<void> {
  const database = await getDatabase();
  const record: CacheMetadataRecord = {
    cacheKey: userCacheKey(userId, 'sync'),
    userId,
    namespace: 'sync',
    lastSyncAt,
  };
  await database.put('cache-metadata', record);
}

export async function getLocalCacheStats(userId: string): Promise<LocalCacheStats> {
  const database = await getDatabase();
  const [attachmentBlobs, avatarBlobs, snapshots, transactions, attachments, metadata] = await Promise.all([
    database.getAllFromIndex('attachment-blobs', 'by-user', userId),
    database.getAllFromIndex('avatar-blobs', 'by-user', userId),
    database.getAllFromIndex('query-snapshots', 'by-user', userId),
    database.getAllFromIndex('transaction-outbox', 'by-user', userId),
    database.getAllFromIndex('attachment-outbox', 'by-user', userId),
    database.get('cache-metadata', userCacheKey(userId, 'sync')),
  ]);
  return {
    imageBytes: [...attachmentBlobs, ...avatarBlobs].reduce((total, blob) => total + blob.sizeBytes, 0),
    imageCount: attachmentBlobs.length + avatarBlobs.length,
    transactionSnapshotCount: snapshots
      .filter((snapshot) => snapshot.kind === 'transactions')
      .reduce((total, snapshot) => total + snapshot.recordCount, 0),
    pendingTransactionCount: transactions.filter((transaction) => transaction.status !== 'SYNCED').length,
    pendingAttachmentCount: attachments.filter((attachment) => attachment.status !== 'ATTACHED').length,
    lastSyncAt: metadata?.lastSyncAt ?? null,
  };
}

export async function clearImageCache(userId: string): Promise<void> {
  const database = await getDatabase();
  const [blobs, avatars, summaries] = await Promise.all([
    database.getAllFromIndex('attachment-blobs', 'by-user', userId),
    database.getAllFromIndex('avatar-blobs', 'by-user', userId),
    database.getAllFromIndex('attachment-summaries', 'by-user', userId),
  ]);
  const transaction = database.transaction(
    ['attachment-blobs', 'avatar-blobs', 'attachment-summaries'],
    'readwrite',
  );
  for (const blob of blobs) transaction.objectStore('attachment-blobs').delete(blob.cacheKey);
  for (const avatar of avatars) transaction.objectStore('avatar-blobs').delete(avatar.cacheKey);
  for (const summary of summaries) {
    transaction.objectStore('attachment-summaries').put({
      ...summary,
      cachedAt: null,
      lastAccessedAt: null,
      cacheState: summary.status === 'DELETED' ? 'DELETED' : 'NOT_CACHED',
    });
  }
  await transaction.done;
}

export async function clearSyncedSnapshots(userId: string): Promise<void> {
  const database = await getDatabase();
  const [snapshots, details, transactions] = await Promise.all([
    database.getAllFromIndex('query-snapshots', 'by-user', userId),
    database.getAllFromIndex('transaction-details', 'by-user', userId),
    database.getAllFromIndex('transaction-outbox', 'by-user', userId),
  ]);
  const transaction = database.transaction(
    ['query-snapshots', 'transaction-details', 'transaction-outbox'],
    'readwrite',
  );
  for (const snapshot of snapshots) {
    if (snapshot.kind === 'transactions' || snapshot.kind === 'note-suggestions') {
      transaction.objectStore('query-snapshots').delete(snapshot.cacheKey);
    }
  }
  for (const detail of details) transaction.objectStore('transaction-details').delete(detail.cacheKey);
  for (const item of transactions) {
    if (item.status === 'SYNCED') transaction.objectStore('transaction-outbox').delete(item.localId);
  }
  await transaction.done;
}

export async function clearAllLocalData(userId: string): Promise<void> {
  const database = await getDatabase();
  const stores: OfflineStoreName[] = [
    'transaction-outbox',
    'attachment-outbox',
    'query-snapshots',
    'transaction-details',
    'attachment-summaries',
    'attachment-blobs',
    'avatar-blobs',
    'cache-metadata',
  ];
  const records = await Promise.all(
    stores.map(async (storeName) => {
      const store = database.transaction(storeName, 'readonly').store;
      const values = await store.index('by-user').getAll(userId);
      return { storeName, values };
    }),
  );
  const transaction = database.transaction(stores, 'readwrite');
  for (const { storeName, values } of records) {
    for (const value of values) {
      const key = 'cacheKey' in value ? value.cacheKey : 'localId' in value ? value.localId : null;
      if (key) transaction.objectStore(storeName).delete(key);
    }
  }
  await transaction.done;
}

export function isTransactionListSnapshot(value: unknown): value is {
  items: TransactionSummary[];
  total: number;
  page: number;
  pageSize: number;
  hasNextPage: boolean;
} {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    Array.isArray(candidate.items) &&
    typeof candidate.total === 'number' &&
    typeof candidate.page === 'number' &&
    typeof candidate.pageSize === 'number' &&
    typeof candidate.hasNextPage === 'boolean'
  );
}
