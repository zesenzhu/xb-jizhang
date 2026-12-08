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
  // 缩略图请求或解码失败后，按“目标用户 + 头像版本”记住降级，下次直接读原图。
  const [originalFallbackFor, setOriginalFallbackFor] = React.useState<string | null>(null);
  const objectUrlsRef = React.useRef<Map<string, string>>(new Map());
  const context = ledgerId ? (`ledger:${ledgerId}` as const) : 'own';
  const fallbackIdentity = `${targetUserId}:${avatar?.version ?? ''}`;
  const useOriginal = originalFallbackFor === fallbackIdentity;
  const effectiveSize = useOriginal ? 'original' : imageSize;
  const resourceKey = avatar
    ? `${viewerUserId ?? 'anonymous'}:${context}:${targetUserId}:${avatar.version}:${effectiveSize}`
    : 'empty';
  const displayName = name.trim() || '用户';
  const initial = displayName.slice(0, 1).toUpperCase();

  React.useEffect(() => {
    let cancelled = false;

    if (!avatar || !viewerUserId) {
      return () => undefined;
    }

    // 读取指定规格：先查本地缓存，未命中再请求受保护的头像接口，并写回缓存。
    const loadSize = async (
      size: 'thumbnail' | 'original',
    ): Promise<{ blob: Blob; fromCache: boolean }> => {
      const cached = await readAvatarBlob(
        viewerUserId,
        context,
        targetUserId,
        avatar.version,
        size,
      ).catch(() => null);
      if (cached) return { blob: cached, fromCache: true };
      const blob = ledgerId
        ? await getLedgerMemberAvatar(ledgerId, targetUserId, size, avatar.version)
        : await getOwnUserAvatar(size, avatar.version);
      await saveAvatarBlob({
        cacheKey: avatarCacheKey(viewerUserId, context, targetUserId, avatar.version, size),
        userId: viewerUserId,
        context,
        targetUserId,
        version: avatar.version,
        size,
        blob,
        mimeType: blob.type || 'image/jpeg',
        sizeBytes: blob.size,
        lastAccessedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      }).catch(() => undefined);
      return { blob, fromCache: false };
    };

    const load = async (): Promise<void> => {
      let blob: Blob;
      try {
        blob = (await loadSize(effectiveSize)).blob;
      } catch (error) {
        // 线上历史头像可能缺少缩略图对象，但原图仍可读；降级用原图，避免列表只剩首字。
        if (effectiveSize !== 'thumbnail') throw error;
        blob = (await loadSize('original')).blob;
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
  }, [avatar, context, effectiveSize, ledgerId, resourceKey, targetUserId, viewerUserId]);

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
          onError={() => {
            // 缩略图能下载但解码失败时同样降级到原图；原图也失败才回退首字。
            if (imageSize === 'thumbnail' && !useOriginal) {
              setOriginalFallbackFor(fallbackIdentity);
              return;
            }
            setFailedKey(resourceKey);
          }}
        />
      ) : loading ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
    </span>
  );
}
