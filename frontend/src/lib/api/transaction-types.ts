import type { ApiSuccessResponse } from './auth-types';
import type { UserAvatarDescriptor } from './auth-types';
import type { TransactionAttachmentSummary } from './attachment-types';
import type { CategoryIconSource } from './category-types';

export type TransactionType = 'EXPENSE' | 'INCOME';

export interface TransactionCategoryRef {
  id: string;
  type: string;
  name: string;
  parentId: string | null;
  /** 分类图标字段与分类列表/统计保持一致；旧接口响应可能暂时缺失。 */
  icon?: string | null;
  iconSource?: CategoryIconSource | null;
  iconKey?: string | null;
  iconAssetId?: string | null;
  defaultKey?: string | null;
  iconUrl?: string | null;
  iconUrlExpiresAt?: string | null;
  color?: string | null;
}

export interface TransactionAccountRef {
  id: string;
  name: string;
  visibility: string;
}

export interface TransactionPayerRef {
  id: string;
  nickname: string | null;
}

/**
 * 账单列表与详情共用的传输结构，字段与后端 `transactionSelect` 保持一致。
 * 不直接复用 Prisma 模型，避免把内部字段带到页面层。
 */
export interface TransactionSummary {
  id: string;
  ledgerId: string;
  type: TransactionType;
  amountCents: number;
  occurredAt: string;
  title: string | null;
  note: string | null;
  categoryId: string | null;
  accountId: string | null;
  fromAccountId: string | null;
  toAccountId: string | null;
  transferGroupId: string | null;
  source: string;
  clientRequestId: string;
  createdById: string;
  /** 创建人安全摘要；列表显示昵称，缺失时回退用户名 */
  createdBy?: {
    id: string;
    username: string;
    nickname: string | null;
    avatar: UserAvatarDescriptor | null;
  } | null;
  updatedById: string;
  payerId: string | null;
  version: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  category: TransactionCategoryRef | null;
  account: TransactionAccountRef | null;
  payer: TransactionPayerRef | null;
  /** 列表和详情都返回已完成附件摘要；临时 accessUrl 只在详情按需获取。 */
  attachmentCount?: number;
  attachments?: TransactionAttachmentSummary[];
}

export interface TransactionListQuery {
  page?: number;
  pageSize?: number;
  type?: TransactionType;
  categoryId?: string;
  /** 一级分类过滤：匹配该一级分类本身及其全部二级分类 */
  categoryRootId?: string;
  /** 只匹配没有分类的账单；与 categoryId/categoryRootId 互斥 */
  uncategorized?: boolean;
  accountId?: string;
  payerId?: string;
  createdById?: string;
  from?: string;
  to?: string;
  keyword?: string;
}

export interface TransactionListResponse {
  items: TransactionSummary[];
  total: number;
  page: number;
  pageSize: number;
  hasNextPage: boolean;
}

export type TransactionListApiResponse = ApiSuccessResponse<TransactionListResponse>;

export interface CreateTransactionInput {
  clientRequestId: string;
  type: TransactionType;
  amountCents: number;
  occurredAt: string;
  categoryId: string;
  accountId?: string | null;
  payerId?: string | null;
  title?: string | null;
  note?: string | null;
}

export interface UpdateTransactionInput {
  version: number;
  type?: TransactionType;
  amountCents?: number;
  occurredAt?: string;
  categoryId?: string;
  accountId?: string | null;
  payerId?: string | null;
  title?: string | null;
  note?: string | null;
}

export interface NoteSuggestion {
  text: string;
  lastUsedAt: string;
}

export interface NoteSuggestionsResponse {
  items: NoteSuggestion[];
}

/** 备注候选的筛选上下文；`type` 暂时只参与前端缓存，不发送给当前 API。 */
export interface NoteSuggestionQuery {
  limit?: number;
  categoryId?: string | null;
  type?: TransactionType;
}
