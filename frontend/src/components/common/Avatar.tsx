'use client';

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import type { UserAvatarDescriptor } from '@/lib/api/auth-types';
import { getLedgerMemberAvatar, getOwnUserAvatar } from '@/lib/api/avatar-api';
import {
  avatarCacheKey,
  readAvatarBlob,
  saveAvatarBlob,
} from '@/lib/offline/storage';
import { cn } from '@/lib/utils';

export interface AvatarProps {
  viewerUserId: string | null;
  targetUserId: string;
  avatar: UserAvatarDescriptor | null;
  /** 有 ledgerId 时读取成员头像；省略时读取本人头像。 */
  ledgerId?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'viewer';
  imageSize?: 'thumbnail' | 'original';
  className?: string;
}

const SIZE_CLASS = {
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-14 text-lg',
  xl: 'size-20 text-2xl',
  viewer: 'size-[min(80vw,24rem)] text-5xl',
} as const;

export function Avatar({
  viewerUserId,
  targetUserId,
  avatar,
  ledgerId,
  name,
  size = 'md',
  imageSize = 'thumbnail',
  className,
}: AvatarProps): React.JSX.Element {
  const [loaded, setLoaded] = React.useState<{ key: string; url: string } | null>(null);
  const [failedKey, setFailedKey] = React.useState<string | null>(null);
  const objectUrlsRef = React.useRef<Map<string, string>>(new Map());
  const context = ledgerId ? (`ledger:${ledgerId}` as const) : 'own';
  const resourceKey = avatar
    ? `${viewerUserId ?? 'anonymous'}:${context}:${targetUserId}:${avatar.version}:${imageSize}`
    : 'empty';
  const displayName = name.trim() || '用户';
  const initial = displayName.slice(0, 1).toUpperCase();

  React.useEffect(() => {
    let cancelled = false;

    if (!avatar || !viewerUserId) {
      return () => undefined;
    }

    const load = async (): Promise<void> => {
      const cached = await readAvatarBlob(
        viewerUserId,
        context,
        targetUserId,
        avatar.version,
        imageSize,
      ).catch(() => null);
      const blob = cached ?? (
        ledgerId
          ? await getLedgerMemberAvatar(ledgerId, targetUserId, imageSize, avatar.version)
          : await getOwnUserAvatar(imageSize, avatar.version)
      );
      if (!cached) {
        await saveAvatarBlob({
          cacheKey: avatarCacheKey(viewerUserId, context, targetUserId, avatar.version, imageSize),
          userId: viewerUserId,
          context,
          targetUserId,
          version: avatar.version,
          size: imageSize,
          blob,
          mimeType: blob.type || 'image/jpeg',
          sizeBytes: blob.size,
          lastAccessedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        }).catch(() => undefined);
      }
      const nextUrl = URL.createObjectURL(blob);
      if (cancelled) {
        URL.revokeObjectURL(nextUrl);
        return;
      }
      objectUrlsRef.current.set(resourceKey, nextUrl);
      setLoaded({ key: resourceKey, url: nextUrl });
    };

    void load().catch(() => {
      if (!cancelled) {
        setFailedKey(resourceKey);
      }
    });

    const objectUrls = objectUrlsRef.current;
    return () => {
      cancelled = true;
      const objectUrl = objectUrls.get(resourceKey);
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrls.delete(resourceKey);
      }
    };
  }, [avatar, context, imageSize, ledgerId, resourceKey, targetUserId, viewerUserId]);

  const imageUrl = loaded?.key === resourceKey ? loaded.url : null;
  const failed = failedKey === resourceKey;
  const loading = Boolean(avatar && viewerUserId && !imageUrl && !failed);

  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-app-border bg-primary/10 font-medium text-primary select-none',
        SIZE_CLASS[size],
        className,
      )}
      aria-label={`${displayName}的头像`}
    >
      {imageUrl && !failed ? (
        // 头像接口返回受保护的 Blob，不能交给 Next Image 生成公开 URL。
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt=""
          className="size-full object-cover"
          onError={() => setFailedKey(resourceKey)}
        />
      ) : loading ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
    </span>
  );
}
