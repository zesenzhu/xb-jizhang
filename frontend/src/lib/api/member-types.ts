import type { ApiSuccessResponse } from './auth-types';
import type { UserAvatarDescriptor } from './auth-types';

export interface LedgerMemberSummary {
  id: string;
  ledgerId: string;
  userId: string;
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
  status: 'ACTIVE' | 'LEFT' | 'REMOVED';
  joinedAt: string;
  user: {
    id: string;
    username: string;
    nickname: string | null;
    avatar: UserAvatarDescriptor | null;
  };
}

export interface LedgerMemberListResponse {
  items: LedgerMemberSummary[];
  total: number;
  page: number;
  pageSize: number;
  hasNextPage: boolean;
}

export type LedgerMemberListApiResponse = ApiSuccessResponse<LedgerMemberListResponse>;

/** Owner 转移结果：服务端同时回传新旧成员，前端据此刷新两行的角色徽标。 */
export interface OwnershipTransferResult {
  previousOwner: LedgerMemberSummary;
  newOwner: LedgerMemberSummary;
}
