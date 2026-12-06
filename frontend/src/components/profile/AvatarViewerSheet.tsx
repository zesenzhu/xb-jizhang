'use client';

import * as React from 'react';
import type { UserAvatarDescriptor } from '@/lib/api/auth-types';
import { Avatar } from '@/components/common/Avatar';
import { BottomSheet, SHEET_BODY_SCROLL_ALONE } from '@/components/ui/bottom-sheet';

export interface AvatarViewerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  avatar: UserAvatarDescriptor | null;
  name: string;
}

export function AvatarViewerSheet({
  open,
  onOpenChange,
  userId,
  avatar,
  name,
}: AvatarViewerSheetProps): React.JSX.Element {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="头像" variant="full">
      <div className={`${SHEET_BODY_SCROLL_ALONE} flex items-center justify-center bg-black/90 p-6`}>
        <Avatar
          viewerUserId={userId}
          targetUserId={userId}
          avatar={avatar}
          name={name}
          size="viewer"
          imageSize="original"
          className="border-white/20 bg-white/10 text-white"
        />
      </div>
    </BottomSheet>
  );
}
