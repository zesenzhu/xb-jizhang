import { useQuery } from '@tanstack/react-query';
import { getNoteSuggestions } from '@/lib/api/note-api';
import type {
  NoteSuggestionQuery,
  NoteSuggestionsResponse,
  TransactionType,
} from '@/lib/api/transaction-types';
import { queryKeys, queryStaleTime } from '@/lib/query/query-config';
import {
  readNoteSuggestionsSnapshot,
  saveNoteSuggestionsSnapshot,
} from '@/lib/offline/storage';

export interface NoteSuggestionsData extends NoteSuggestionsResponse {
  source: 'remote' | 'cache' | 'empty';
}

export function isNoteSuggestionsResponse(value: unknown): value is NoteSuggestionsResponse {
  if (typeof value !== 'object' || value === null) return false;
  const items = (value as { items?: unknown }).items;
  return Array.isArray(items) && items.every((item) => {
    if (typeof item !== 'object' || item === null) return false;
    const candidate = item as { text?: unknown; lastUsedAt?: unknown };
    return typeof candidate.text === 'string' && typeof candidate.lastUsedAt === 'string';
  });
}

/** 在线请求失败或离线时只回退到相同账号、账本、收支类型和分类的快照。 */
export async function loadNoteSuggestions(options: {
  userId: string | null;
  ledgerId: string;
  query: Required<Pick<NoteSuggestionQuery, 'limit' | 'type'>> & Pick<NoteSuggestionQuery, 'categoryId'>;
  isOnline: boolean;
  dependencies?: {
    fetchRemote?: (ledgerId: string, query: NoteSuggestionQuery) => Promise<NoteSuggestionsResponse>;
    readCache?: () => Promise<NoteSuggestionsResponse | null>;
    saveCache?: (value: NoteSuggestionsResponse) => Promise<void>;
  };
}): Promise<NoteSuggestionsData> {
  const { userId, ledgerId, query, isOnline, dependencies } = options;
  const readCache = async (): Promise<NoteSuggestionsResponse | null> => {
    if (dependencies?.readCache) {
      try {
        const value = await dependencies.readCache();
        return isNoteSuggestionsResponse(value) ? value : null;
      } catch {
        return null;
      }
    }
    if (!userId) return null;
    try {
      const record = await readNoteSuggestionsSnapshot(userId, ledgerId, query);
      return record && isNoteSuggestionsResponse(record.value) ? record.value : null;
    } catch {
      return null;
    }
  };

  if (!isOnline) {
    const cached = await readCache();
    return cached ? { ...cached, source: 'cache' } : { items: [], source: 'empty' };
  }

  try {
    const response = await (dependencies?.fetchRemote ?? getNoteSuggestions)(ledgerId, query);
    if (userId) {
      if (dependencies?.saveCache) {
        await dependencies.saveCache(response).catch(() => undefined);
      } else {
        await saveNoteSuggestionsSnapshot({ userId, ledgerId, query, value: response }).catch(() => undefined);
      }
    }
    return { ...response, source: 'remote' };
  } catch (error) {
    const cached = await readCache();
    if (cached) return { ...cached, source: 'cache' };
    throw error;
  }
}

export function useNoteSuggestions(options: {
  userId: string | null;
  ledgerId: string;
  type: TransactionType;
  categoryId: string | null;
  isOnline: boolean;
  enabled: boolean;
}) {
  const { userId, ledgerId, type, categoryId, isOnline, enabled } = options;
  const query = { limit: 10, type, categoryId } as const;
  return useQuery({
    queryKey: queryKeys.transactions.noteSuggestions(ledgerId, query),
    queryFn: () => loadNoteSuggestions({ userId, ledgerId, query, isOnline }),
    staleTime: isOnline ? queryStaleTime.noteSuggestions : 0,
    enabled: enabled && Boolean(ledgerId) && Boolean(categoryId),
  });
}
