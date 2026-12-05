export const USER_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const USER_AVATAR_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const USER_AVATAR_MAX_PIXELS = 40_000_000;
export const USER_AVATAR_THUMBNAIL_SIZE = 256;
export const USER_AVATAR_ORPHAN_TTL_MS = 24 * 60 * 60 * 1000;
export const USER_AVATAR_PROCESSING_LEASE_MS = 10 * 60 * 1000;
export const USER_AVATAR_CLEANUP_INTERVAL_MS = 60 * 1000;

export const USER_AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type UserAvatarMimeType = (typeof USER_AVATAR_MIME_TYPES)[number];
export type UserAvatarSize = 'thumbnail' | 'original';

export function detectUserAvatarMimeType(buffer: Buffer): UserAvatarMimeType | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function userAvatarMimeTypeForImageFormat(
  format: string | undefined,
): UserAvatarMimeType | null {
  if (format === 'jpeg') return 'image/jpeg';
  if (format === 'png') return 'image/png';
  if (format === 'webp') return 'image/webp';
  return null;
}

export function extensionForUserAvatar(mimeType: UserAvatarMimeType): string {
  return mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
}
