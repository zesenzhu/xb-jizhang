'use client';

import * as React from 'react';
import { MessageSquare, Trash2 } from 'lucide-react';
import { BottomSheet, SHEET_BODY_SCROLL_ALONE } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AiSessionRecord } from '@/lib/offline/ai-storage-types';

/**
 * 历史面板属性。
 * sessions 已按更新时间倒序；删除与清空由父组件执行二次确认后的持久化操作。
 */
export interface AiHistorySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions: readonly AiSessionRecord[];
  activeSessionId: string | null;
  onSelect: (session: AiSessionRecord) => void;
  onDelete: (session: AiSessionRecord) => void | Promise<void>;
  onClearAll: () => void | Promise<void>;
}

/**
 * 把最近更新时间格式化为“月/日 时:分”；非法时间返回空串，避免出现 Invalid Date。
 */
function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * 本地会话历史面板。
 * 支持打开、删除单个会话和清空全部；空态明确说明还没有记录。
 */
export function AiHistorySheet({
  open,
  onOpenChange,
  sessions,
  activeSessionId,
  onSelect,
  onDelete,
  onClearAll,
}: AiHistorySheetProps): React.JSX.Element {
  // 删除与清空都需要二次确认；确认后把持久化交给父组件，面板只负责触发。
  const handleDelete = (session: AiSessionRecord): void => {
    if (!window.confirm(`删除会话「${session.title}」？此操作不可恢复。`)) return;
    void onDelete(session);
  };

  const handleClear = (): void => {
    if (!window.confirm('清空全部对话历史？此操作不可恢复。')) return;
    void onClearAll();
  };

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="对话历史">
      <div className={SHEET_BODY_SCROLL_ALONE}>
        {sessions.length === 0 ? (
          <div className="py-10 text-center text-sm text-text-muted">还没有对话记录</div>
        ) : (
          <ul className="space-y-1">
            {sessions.map((session) => {
              const active = session.sessionId === activeSessionId;
              return (
                <li key={session.sessionId} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSelect(session)}
                    aria-current={active ? 'true' : undefined}
                    className={cn(
                      'flex min-w-0 flex-1 flex-col rounded-xl px-3 py-2.5 text-left transition-colors',
                      active ? 'bg-primary/10' : 'hover:bg-app-card-subtle',
                    )}
                  >
                    <span
                      className={cn(
                        'truncate text-sm',
                        active ? 'font-semibold text-primary' : 'text-text-main',
                      )}
                    >
                      {session.title}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1 text-[11px] text-text-tertiary">
                      <MessageSquare size={11} aria-hidden="true" />
                      {session.ledgerName ?? '通用对话'} · {session.messageCount} 条 ·{' '}
                      {formatUpdatedAt(session.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(session)}
                    aria-label={`删除会话 ${session.title}`}
                    className="rounded-lg p-2 text-text-tertiary transition-colors hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {sessions.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            className="mt-3 w-full text-rose-600 hover:text-rose-700"
            onClick={handleClear}
          >
            清空全部历史
          </Button>
        )}
      </div>
    </BottomSheet>
  );
}
