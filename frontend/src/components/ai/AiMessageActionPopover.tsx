'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { Copy, FileText, Pencil, RotateCcw } from 'lucide-react';
import { computePopoverPosition, type PopoverAnchor } from '@/lib/ai/popover-position';
import { cn } from '@/lib/utils';

export interface AiMessageActionPopoverProps {
  anchor: PopoverAnchor;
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
  icon: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}

const MENU_WIDTH = 176;
const MENU_HEIGHT = 120;
const VIEWPORT_GAP = 8;

/**
 * 锚定消息气泡的操作浮层。
 *
 * 优先显示在气泡上方，空间不足时翻到下方；点击外部、滚动、缩放或按 Esc 关闭。
 * 使用 portal 挂到 body，避免被消息滚动容器裁剪。
 */
export function AiMessageActionPopover({
  anchor,
  role,
  streaming,
  onClose,
  onCopy,
  onSelectText,
  onEdit,
  onRegenerate,
}: AiMessageActionPopoverProps): React.JSX.Element | null {
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const mounted = typeof document !== 'undefined';

  React.useEffect(() => {
    if (!mounted) return;
    menuRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    // 滚动或缩放后锚点会失效，直接关闭比重新定位更稳定。
    const handleViewportChange = (): void => onClose();
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [mounted, onClose]);

  if (!mounted) return null;

  const { top, left } = computePopoverPosition(
    anchor,
    window.innerWidth,
    window.innerHeight,
    MENU_WIDTH,
    MENU_HEIGHT,
    VIEWPORT_GAP,
  );

  const actions: ActionItem[] =
    role === 'user'
      ? [
          {
            key: 'edit',
            label: '修改',
            icon: <Pencil size={15} aria-hidden="true" />,
            disabled: streaming,
            onClick: onEdit,
          },
          { key: 'copy', label: '复制', icon: <Copy size={15} aria-hidden="true" />, onClick: onCopy },
          {
            key: 'select',
            label: '选择文本',
            icon: <FileText size={15} aria-hidden="true" />,
            onClick: onSelectText,
          },
        ]
      : [
          { key: 'copy', label: '复制', icon: <Copy size={15} aria-hidden="true" />, onClick: onCopy },
          {
            key: 'select',
            label: '选择文本',
            icon: <FileText size={15} aria-hidden="true" />,
            onClick: onSelectText,
          },
          {
            key: 'regenerate',
            label: '重新生成',
            icon: <RotateCcw size={15} aria-hidden="true" />,
            disabled: streaming,
            onClick: onRegenerate,
          },
        ];

  return createPortal(
    <>
      {/* 透明遮罩只负责点击外部关闭，不吞滚动事件。 */}
      <div className="fixed inset-0 z-[54]" onPointerDown={onClose} aria-hidden="true" />
      <div
        ref={menuRef}
        role="menu"
        tabIndex={-1}
        aria-label="消息操作"
        style={{ top, left, width: MENU_WIDTH }}
        className="fixed z-[55] overflow-hidden rounded-xl border border-app-border bg-app-card p-1 shadow-xl outline-none"
      >
        {actions.map((action) => (
          <button
            key={action.key}
            type="button"
            role="menuitem"
            disabled={action.disabled}
            onClick={() => {
              onClose();
              action.onClick();
            }}
            className={cn(
              'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-text-main transition-colors',
              'hover:bg-app-card-subtle disabled:cursor-not-allowed disabled:opacity-40',
            )}
          >
            <span className="text-text-muted">{action.icon}</span>
            {action.label}
          </button>
        ))}
      </div>
    </>,
    document.body,
  );
}
