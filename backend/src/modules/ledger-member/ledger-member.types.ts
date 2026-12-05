import type { LedgerMemberRole, LedgerMemberStatus } from '@prisma/client';
import type { UserAvatarDescriptor } from '../auth/auth.types';

export interface LedgerMemberSummary {
  id: string;
  ledgerId: string;
  userId: string;
  role: LedgerMemberRole;
  status: LedgerMemberStatus;
  joinedAt: Date;
  user: {
    id: string;
    username: string;
    nickname: string | null;
    avatar: UserAvatarDescriptor | null;
  };
}

export interface OwnershipTransferResult {
  previousOwner: LedgerMemberSummary;
  newOwner: LedgerMemberSummary;
}
