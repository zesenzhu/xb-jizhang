import type { CategoryIconSource, TransactionType } from '@prisma/client';
import type { UserAvatarDescriptor } from '../auth/auth.types';

export interface CreateTransactionInput {
  clientRequestId: string;
  type: Extract<TransactionType, 'EXPENSE' | 'INCOME'>;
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
  type?: Extract<TransactionType, 'EXPENSE' | 'INCOME'>;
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
  lastUsedAt: Date;
}

export interface TransactionQuery {
  page: number;
  pageSize: number;
  type?: Extract<TransactionType, 'EXPENSE' | 'INCOME'>;
  categoryId?: string;
  categoryRootId?: string;
  uncategorized?: boolean;
  accountId?: string;
  payerId?: string;
  createdById?: string;
  from?: string;
  to?: string;
  keyword?: string;
  /** 内部 AI 工具使用：false 时关键词只匹配标题。 */
  searchNotes?: boolean;
  /** 内部 AI 工具使用：金额下限/上限，整数分，边界包含。 */
  minAmountCents?: number;
  maxAmountCents?: number;
  /** 内部 AI 工具使用：只保留收入/支出，排除转账。 */
  excludeTransfers?: boolean;
}

export interface TransactionSummary {
  id: string;
  ledgerId: string;
  type: TransactionType;
  amountCents: number;
  occurredAt: Date;
  title: string | null;
  note: string | null;
  noteUpdatedAt: Date | null;
  categoryId: string | null;
  accountId: string | null;
  fromAccountId: string | null;
  toAccountId: string | null;
  transferGroupId: string | null;
  source: string;
  clientRequestId: string;
  createdById: string;
  createdBy: {
    id: string;
    username: string;
    nickname: string | null;
    avatar: UserAvatarDescriptor | null;
  };
  updatedById: string;
  payerId: string | null;
  version: number;
  attachmentCount?: number;
  attachments?: Array<{
    id: string;
    transactionId: string;
    status: string;
    mimeType: string | null;
    sizeBytes: number | null;
    originalName: string | null;
    createdAt: Date;
  }>;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  category: {
    id: string;
    type: string;
    name: string;
    parentId: string | null;
    icon: string | null;
    iconSource: CategoryIconSource;
    iconKey: string | null;
    iconAssetId: string | null;
    defaultKey: string | null;
    iconUrl: string | null;
    iconUrlExpiresAt: Date | null;
    color: string | null;
  } | null;
  account: { id: string; name: string; visibility: string } | null;
  payer: {
    id: string;
    nickname: string | null;
    avatar: UserAvatarDescriptor | null;
  } | null;
}
