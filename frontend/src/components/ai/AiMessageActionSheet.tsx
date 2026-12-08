'use client';

import * as React from 'react';
import { Copy, FileText, Pencil, RotateCcw } from 'lucide-react';
import { BottomSheet, SHEET_BODY_SCROLL_ALONE } from '@/components/ui/bottom-sheet';

export interface AiMessageActionSheetProps {
  open: boolean;
  role: 'user' | 'assistant';
  streaming: boolean;
  onClose: () => void;
  onCopy: () => void;
  onSelectText: () => void;
  onEdit: () => void;
  onRegenerate: () => void;
}

interface ActionItem {
  key: string;
  label: string;
  description?: string;
  icon: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * 长按消息后的操作面板。
 *
 * 用户消息：修改、复制、选择文本；助手消息：复制、选择文本、重新生成。
 * 生成过程中禁止修改/重新生成，避免和当前请求的上下文竞争。
 */
export function AiMessageActionSheet({
  open,
  role,
  streaming,
  onClose,
  onCopy,
  onSelectText,
  onEdit,
  onRegenerate,
}: AiMessageActionSheetProps): React.JSX.Element {
  const actions: ActionItem[] =
    role === 'user'
      ? [
          {
            key: 'edit',
            label: '修改',
            description: streaming ? '生成中，稍后再修改' : '修改后重新发送，会覆盖后续对话',
            icon: <Pencil size={16} aria-hidden="true" />,
            disabled: streaming,
            onClick: onEdit,
          },
          {
            key: 'copy',
            label: '复制',
            icon: <Copy size={16} aria-hidden="true" />,
            onClick: onCopy,
          },
          {
            key: 'select',
            label: '选择文本',
            icon: <FileText size={16} aria-hidden="true" />,
            onClick: onSelectText,
          },
        ]
      : [
          {
            key: 'copy',
            label: '复制',
            icon: <Copy size={16} aria-hidden="true" />,
            onClick: onCopy,
          },
          {
            key: 'select',
            label: '选择文本',
            icon: <FileText size={16} aria-hidden="true" />,
            onClick: onSelectText,
          },
          {
            key: 'regenerate',
            label: '重新生成',
            description: streaming ? '生成中，稍后再试' : '会重新请求该回答',
            icon: <RotateCcw size={16} aria-hidden="true" />,
            disabled: streaming,
            onClick: onRegenerate,
          },
        ];

  return (
    <BottomSheet open={open} onOpenChange={(next) => (!next ? onClose() : undefined)} title="消息操作">
      <div className={SHEET_BODY_SCROLL_ALONE}>
        <ul className="space-y-1">
          {actions.map((action) => (
            <li key={action.key}>
              <button
                type="button"
                disabled={action.disabled}
                onClick={() => {
                  onClose();
                  action.onClick();
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm text-text-main transition-colors hover:bg-app-card-subtle disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  {action.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{action.label}</span>
                  {action.description && (
                    <span className="mt-0.5 block text-xs text-text-tertiary">
                      {action.description}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </BottomSheet>
  );
}
