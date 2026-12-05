'use client';

import * as React from 'react';
import { Copy, LoaderCircle, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import type { TransactionSummary } from '@/lib/api/transaction-types';
import { cn } from '@/lib/utils';
import { offsetForSwipe, resolveSwipeDirection, type SwipeDirection } from '@/lib/bill/swipe-gesture';
import { BillRow } from './BillRow';

export interface SwipeableBillRowProps {
  bill: TransactionSummary;
  expanded: SwipeDirection;
  canCopy: boolean;
  canEdit: boolean;
  canDelete: boolean;
  copyPending?: boolean;
  onExpandedChange: (direction: SwipeDirection) => void;
  onClick: (bill: TransactionSummary) => void;
  onCopy: (bill: TransactionSummary) => void;
  onEdit: (bill: TransactionSummary) => void;
  onDelete: (bill: TransactionSummary) => void;
}

/** 账单行的滑动层只负责展开操作区，所有写操作必须由可见按钮点击触发。 */
export function SwipeableBillRow({
  bill,
  expanded,
  canCopy,
  canEdit,
  canDelete,
  copyPending = false,
  onExpandedChange,
  onClick,
  onCopy,
  onEdit,
  onDelete,
}: SwipeableBillRowProps): React.JSX.Element {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const startRef = React.useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = React.useRef(false);
  const suppressionTimerRef = React.useRef<number | null>(null);
  const articleRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => () => {
    if (suppressionTimerRef.current !== null) window.clearTimeout(suppressionTimerRef.current);
  }, []);

  React.useEffect(() => {
    if (!menuOpen) return;
    const closeWhenOutside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !articleRef.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeWhenOutside);
    return () => document.removeEventListener('pointerdown', closeWhenOutside);
  }, [menuOpen]);

  const handleTouchStart = (event: React.TouchEvent<HTMLElement>): void => {
    const touch = event.touches[0];
    if (!touch) return;
    startRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLElement>): void => {
    const start = startRef.current;
    const touch = event.changedTouches[0];
    startRef.current = null;
    if (!start || !touch) return;
    const direction = resolveSwipeDirection(
      start.x,
      start.y,
      touch.clientX,
      touch.clientY,
      window.innerWidth,
    );
    if (!direction) return;
    if ((direction === 'right' && !canCopy) || (direction === 'left' && !canEdit && !canDelete)) {
      onExpandedChange(null);
      return;
    }
    suppressClickRef.current = true;
    if (suppressionTimerRef.current !== null) window.clearTimeout(suppressionTimerRef.current);
    suppressionTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressionTimerRef.current = null;
    }, 500);
    if (expanded && expanded !== direction) onExpandedChange(null);
    else onExpandedChange(direction);
  };

  const handleRowClick = (): void => {
    if (suppressClickRef.current) return;
    if (expanded) {
      onExpandedChange(null);
      return;
    }
    onClick(bill);
  };

  const runAction = (action: () => void): void => {
    setMenuOpen(false);
    onExpandedChange(null);
    action();
  };

  const translateX = offsetForSwipe(expanded, Number(canEdit) + Number(canDelete));
  const moreDirection: SwipeDirection = canEdit || canDelete ? 'left' : canCopy ? 'right' : null;
  return (
    <article
      ref={articleRef}
      data-bill-swipe-row="true"
      className="relative overflow-hidden bg-app-card"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {expanded === 'right' && canCopy && (
        <div className="absolute inset-y-0 left-0 flex w-24 items-stretch bg-primary">
          <button
            type="button"
            aria-label={`复制账单 ${bill.title?.trim() || bill.category?.name || ''}`.trim()}
            onClick={() => runAction(() => onCopy(bill))}
            disabled={copyPending}
            aria-busy={copyPending}
            className="flex w-full items-center justify-center gap-1 text-xs font-semibold text-white disabled:opacity-70"
          >
            {copyPending ? <LoaderCircle size={15} className="animate-spin" /> : <Copy size={15} />}
            复制
          </button>
        </div>
      )}

      {expanded === 'left' && (canEdit || canDelete) && (
        <div className="absolute inset-y-0 right-0 flex items-stretch bg-app-card-subtle">
          {canEdit && (
            <button
              type="button"
              aria-label={`编辑账单 ${bill.title?.trim() || bill.category?.name || ''}`.trim()}
              onClick={() => runAction(() => onEdit(bill))}
              className="flex w-20 items-center justify-center gap-1 text-xs font-semibold text-text-main"
            >
              <Pencil size={15} />
              编辑
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              aria-label={`删除账单 ${bill.title?.trim() || bill.category?.name || ''}`.trim()}
              onClick={() => runAction(() => onDelete(bill))}
              className="flex w-20 items-center justify-center gap-1 text-xs font-semibold text-rose-600"
            >
              <Trash2 size={15} />
              删除
            </button>
          )}
        </div>
      )}

      <div
        className={cn(
          'group relative z-10 transition-transform duration-200 ease-out',
          expanded && 'shadow-sm',
        )}
        style={{ transform: `translateX(${translateX}px)` }}
      >
        <BillRow bill={bill} onClick={handleRowClick} className="bg-app-card md:pr-14" />
        {moreDirection && (
          <button
            type="button"
            aria-label={`更多操作：${bill.title?.trim() || bill.category?.name || '账单'}`}
            aria-expanded={expanded !== null}
            onClick={(event) => {
              event.stopPropagation();
              setMenuOpen((value) => !value);
            }}
            className="pointer-events-none absolute right-2 top-1/2 z-20 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-app-card-subtle text-text-muted opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary md:pointer-events-auto md:opacity-100"
          >
            <MoreHorizontal size={18} />
          </button>
        )}
        {menuOpen && (
          <div
            role="menu"
            className="absolute right-2 top-12 z-30 min-w-28 rounded-xl border border-app-border bg-app-card p-1 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            {canCopy && (
              <button
                type="button"
                role="menuitem"
                onClick={() => runAction(() => onCopy(bill))}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-text-main hover:bg-app-card-subtle"
              >
                <Copy size={14} />
                复制
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                role="menuitem"
                onClick={() => runAction(() => onEdit(bill))}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-text-main hover:bg-app-card-subtle"
              >
                <Pencil size={14} />
                编辑
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                role="menuitem"
                onClick={() => runAction(() => onDelete(bill))}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-rose-600 hover:bg-rose-50"
              >
                <Trash2 size={14} />
                删除
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
