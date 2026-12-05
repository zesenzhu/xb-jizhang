import { userClient } from './user-client';
import type { ApiSuccessResponse } from './auth-types';
import type { NoteSuggestionQuery, NoteSuggestionsResponse } from './transaction-types';

function unwrap<T>(response: { data: ApiSuccessResponse<T> }): T {
  return response.data.data;
}

/** 当前用户在当前账本中最近使用的备注；服务端负责账本隔离、去重和 200 字过滤。 */
export async function getNoteSuggestions(
  ledgerId: string,
  queryOrLimit: NoteSuggestionQuery | number = {},
): Promise<NoteSuggestionsResponse> {
  const query = typeof queryOrLimit === 'number' ? { limit: queryOrLimit } : queryOrLimit;
  const params: { limit: number; categoryId?: string } = {
    limit: query.limit ?? 10,
  };
  if (query.categoryId) params.categoryId = query.categoryId;

  return unwrap(
    await userClient.get<ApiSuccessResponse<NoteSuggestionsResponse>>(
      `/ledgers/${encodeURIComponent(ledgerId)}/note-suggestions`,
      // type 只用于前端缓存隔离，当前服务端依据 categoryId 推导收支类型。
      { params },
    ),
  );
}
