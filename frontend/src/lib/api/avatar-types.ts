import type { ApiSuccessResponse, UserSummary } from './auth-types';

export type UserAvatarMimeType = 'image/jpeg' | 'image/png' | 'image/webp';
export type UserAvatarSize = 'thumbnail' | 'original';

export interface CreateUserAvatarUploadInput {
  clientRequestId: string;
  fileName: string;
  mimeType: UserAvatarMimeType;
  sizeBytes: number;
}

export interface UserAvatarUploadSession {
  assetId: string;
  status: 'PENDING';
  uploadMethod: 'PUT';
  uploadUrl: string;
  requiredHeaders: Record<string, string>;
  expiresAt: string;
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

export type UserAvatarUploadSessionResponse = ApiSuccessResponse<UserAvatarUploadSession>;
export type CompletedUserAvatarResponse = ApiSuccessResponse<CompletedUserAvatar>;
export type UserAvatarProfileResponse = ApiSuccessResponse<UserSummary>;
export type UserAvatarRemoveResponse = ApiSuccessResponse<null>;
