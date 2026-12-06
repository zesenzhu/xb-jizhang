'use client';

import * as React from 'react';
import { ImagePlus, RotateCcw, Trash2 } from 'lucide-react';
import type { UserAvatarDescriptor, UserSummary } from '@/lib/api/auth-types';
import {
  activateUserAvatar,
  completeUserAvatarUpload,
  createUserAvatarUploadSession,
  removeUserAvatar,
  uploadUserAvatarObject,
} from '@/lib/api/avatar-api';
import { ApiRequestError } from '@/lib/api/errors';
import { BottomSheet, SHEET_BODY_SCROLL_ALONE } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { cropAvatarFile, USER_AVATAR_ACCEPT, validateAvatarFile } from '@/lib/bill/avatar-validation';
import { cn } from '@/lib/utils';

export interface AvatarUploadSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentAvatar: UserAvatarDescriptor | null;
  onUpdated: (user: UserSummary) => void;
  onRemoved: () => void;
}

export function AvatarUploadSheet({
  open,
  onOpenChange,
  currentAvatar,
  onUpdated,
  onRemoved,
}: AvatarUploadSheetProps): React.JSX.Element {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [step, setStep] = React.useState<'choose' | 'uploading' | 'removing'>('choose');
  const [progress, setProgress] = React.useState(0);
  const uploadControllerRef = React.useRef<AbortController | null>(null);

  const resetSelection = React.useCallback((): void => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setFile(null);
    setError(null);
    setProgress(0);
    if (inputRef.current) inputRef.current.value = '';
  }, [previewUrl]);

  const selectFile = (nextFile: File | null): void => {
    if (!nextFile) return;
    const validationError = validateAvatarFile(nextFile);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(nextFile);
    setPreviewUrl(URL.createObjectURL(nextFile));
    setError(null);
  };

  const submit = async (): Promise<void> => {
    if (!file || step !== 'choose') return;
    setStep('uploading');
    setError(null);
    setProgress(0);
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    try {
      const cropped = await cropAvatarFile(file);
      if (controller.signal.aborted) throw new Error('头像上传已取消');
      const session = await createUserAvatarUploadSession({
        clientRequestId: crypto.randomUUID(),
        fileName: 'avatar.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: cropped.size,
      });
      if (session.status === 'PENDING') {
        await uploadUserAvatarObject(session.uploadUrl, session.requiredHeaders, cropped, {
          signal: controller.signal,
          onProgress: (loaded, total) => setProgress(total > 0 ? Math.round((loaded / total) * 100) : 0),
        });
        await completeUserAvatarUpload(session.assetId);
      }
      const updated = await activateUserAvatar(session.assetId);
      onUpdated(updated);
      resetSelection();
      onOpenChange(false);
    } catch (reason) {
      const message = reason instanceof ApiRequestError
        ? reason.message
        : reason instanceof Error
          ? reason.message
          : '头像上传失败，请稍后重试';
      setError(message);
    } finally {
      uploadControllerRef.current = null;
      setStep('choose');
    }
  };

  const cancelUpload = (): void => {
    uploadControllerRef.current?.abort();
  };

  const remove = async (): Promise<void> => {
    if (!currentAvatar || step !== 'choose') return;
    if (!window.confirm('确定移除当前头像吗？')) return;
    setStep('removing');
    setError(null);
    try {
      await removeUserAvatar();
      onRemoved();
      resetSelection();
      onOpenChange(false);
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message : '移除头像失败，请稍后重试');
    } finally {
      setStep('choose');
    }
  };

  const busy = step !== 'choose';
  return (
    <BottomSheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          onOpenChange(true);
        } else if (!busy) {
          resetSelection();
          onOpenChange(false);
        }
      }}
      title="更换头像"
    >
      <div className={cn(SHEET_BODY_SCROLL_ALONE, 'space-y-4')}>
        <input
          ref={inputRef}
          type="file"
          accept={USER_AVATAR_ACCEPT}
          className="hidden"
          onChange={(event) => selectFile(event.target.files?.[0] ?? null)}
        />

        {previewUrl ? (
          <div className="space-y-3">
            <div className="mx-auto aspect-square w-52 overflow-hidden rounded-full border-4 border-primary/20 bg-app-card-subtle">
              {/* 这里仅展示居中裁切区域，最终 Blob 会由 canvas 按相同规则生成。 */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewUrl} alt="头像预览" className="size-full object-cover" />
            </div>
            <p className="text-center text-xs text-text-muted">将使用图片中央的正方形区域</p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                disabled={step === 'removing'}
                onClick={busy ? cancelUpload : resetSelection}
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                {busy ? '取消上传' : '重新选择'}
              </Button>
              <Button type="button" className="flex-1" isLoading={busy} onClick={() => void submit()} disabled={busy}>
                保存头像
              </Button>
            </div>
            {step === 'uploading' && (
              <div className="space-y-1" aria-live="polite">
                <div className="h-1.5 overflow-hidden rounded-full bg-app-card-subtle">
                  <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
                </div>
                <p className="text-center text-[11px] text-text-tertiary">
                  {progress > 0 ? `正在上传 ${progress}%` : '正在准备头像…'}
                </p>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-app-border px-4 py-10 text-sm text-text-muted active:bg-app-card-subtle"
            onClick={() => inputRef.current?.click()}
          >
            <ImagePlus className="size-8 text-primary" aria-hidden="true" />
            <span>选择图片</span>
            <span className="text-[11px] text-text-tertiary">支持 JPEG、PNG、WebP，最大 2 MB</span>
          </button>
        )}

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

        {currentAvatar && !previewUrl && (
          <Button type="button" variant="outline" className="w-full text-rose-600" disabled={busy} onClick={() => void remove()}>
            <Trash2 className="size-4" aria-hidden="true" />
            移除当前头像
          </Button>
        )}
      </div>
    </BottomSheet>
  );
}
