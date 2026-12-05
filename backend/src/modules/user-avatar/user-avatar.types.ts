import type { UserAvatarAssetStatus } from '@prisma/client';
import type { UserAvatarMimeType, UserAvatarSize } from './user-avatar.constants';

export interface CreateUserAvatarUploadInput {
  clientRequestId: string;
  fileName: string;
  mimeType: UserAvatarMimeType;
  sizeBytes: number;
}

export interface UserAvatarSummary {
  version: string;
}

export interface UserAvatarUploadSession {
  assetId: string;
  status: UserAvatarAssetStatus;
  uploadMethod: 'PUT';
  uploadUrl: string;
  requiredHeaders: Record<string, string>;
  expiresAt: Date;
  reused: boolean;
}

export interface CompletedUserAvatar {
  assetId: string;
  status: 'READY';
  version: string;
  mimeType: UserAvatarMimeType;
  sizeBytes: number;
  thumbnailSizeBytes: number;
  width: number;
  height: number;
}

export interface UserAvatarImage {
  body: Buffer;
  contentType: UserAvatarMimeType;
  size: UserAvatarSize;
}
