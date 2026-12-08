'use client';

import * as React from 'react';
import { Copy, LoaderCircle, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import type { TransactionSummary } from '@/lib/api/transaction-types';
import { cn } from '@/lib/utils';
import {
  clampSwipeOffset,
  offsetForSwipe,
  resolveSwipeDirection,
  resolveSwipeRelease,
  type SwipeDirection,
} from '@/lib/bill/swipe-gesture';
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

/** 与操作按钮宽度保持一致：编辑/删除各 80px，复制 96px。 */
const ROW_ACTION_WIDTH = 80;
const ROW_COPY_WIDTH = 96;
/** 手指移动超过该距离才锁定横向手势，避免轻触误判。 */
const ROW_SWIPE_LOCK_PX = 8;
/** 屏幕左右边缘交给系统返回手势，不启动行滑动。 */
const ROW_EDGE_GUARD_PX = 24;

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
  /**
   * 拖动中的实时位移。active=false 时表示没有手势，内容按 expanded 的固定位移渲染；
   * active=true 时直接使用 offset，让滑动跟手，而不是松手后才跳动。
   */
  const [drag, setDrag] = React.useState<{
    offset: number;
    direction: SwipeDirection;
    active: boolean;
  }>({ offset: 0, direction: null, active: false });
  const gestureRef = React.useRef<{
    startX: number;
    startY: number;
    baseOffset: number;
    axis: 'x' | 'y' | null;
  } | null>(null);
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

  const swipeLimits = {
    left: (Number(canEdit) + Number(canDelete)) * ROW_ACTION_WIDTH,
    right: canCopy ? ROW_COPY_WIDTH : 0,
  };

  /**
   * 记录起点和当前展开位移。
   * 从已展开状态继续拖动时以展开位移为基准，手指可以继续拉开或推回关闭。
   */
  const handleTouchStart = (event: React.TouchEvent<HTMLElement>): void => {
    const touch = event.touches[0];
    if (!touch) return;
    const baseOffset =
      expanded === 'right' ? swipeLimits.right : expanded === 'left' ? -swipeLimits.left : 0;
    gestureRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      baseOffset,
      axis: null,
    };
    setDrag({ offset: baseOffset, direction: expanded, active: true });
  };

  /**
   * 实时跟手：先判断横向/纵向意图，横向时把位移写进 state，
   * 让内容在手指移动过程中就跟着走；纵向则完全交给页面滚动。
   */
  const handleTouchMove = (event: React.TouchEvent<HTMLElement>): void => {
    const gesture = gestureRef.current;
    const touch = event.touches[0];
    if (!gesture || !touch) return;

    const deltaX = touch.clientX - gesture.startX;
    const deltaY = touch.clientY - gesture.startY;

    if (gesture.axis === null) {
      if (Math.abs(deltaX) < ROW_SWIPE_LOCK_PX && Math.abs(deltaY) < ROW_SWIPE_LOCK_PX) return;
      const horizontal = Math.abs(deltaX) >= Math.abs(deltaY) * 1.3;
      const allowed =
        horizontal &&
        gesture.startX > ROW_EDGE_GUARD_PX &&
        gesture.startX < window.innerWidth - ROW_EDGE_GUARD_PX;
      // 纵向优先：一旦判定为滚动就不再响应横向位移，避免浏览列表时误触。
      if (!allowed) {
        gesture.axis = 'y';
        return;
      }
      gesture.axis = 'x';
    }
    if (gesture.axis !== 'x') return;

    const offset = clampSwipeOffset(gesture.baseOffset + deltaX, swipeLimits);
    setDrag({
      offset,
      direction: offset > 0 ? 'right' : offset < 0 ? 'left' : null,
      active: true,
    });
  };

  /**
   * 松手吸附：超过操作区 40% 视为展开，否则收回。
   * 只有方向发生变化时才通知父组件，避免同一方向重复 setState。
   */
  const handleTouchEnd = (event: React.TouchEvent<HTMLElement>): void => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    const touch = event.changedTouches[0];
    if (!gesture || gesture.axis !== 'x' || !touch) {
      setDrag({ offset: 0, direction: null, active: false });
      return;
    }

    const offset = clampSwipeOffset(
      gesture.baseOffset + (touch.clientX - gesture.startX),
      swipeLimits,
    );
    const released = resolveSwipeRelease(offset, swipeLimits);
    const permitted =
      released === 'right' ? canCopy : released === 'left' ? canEdit || canDelete : true;
    const nextDirection = permitted ? released : null;

    if (Math.abs(offset - gesture.baseOffset) > ROW_SWIPE_LOCK_PX) {
      suppressClickRef.current = true;
      if (suppressionTimerRef.current !== null) {
        window.clearTimeout(suppressionTimerRef.current);
      }
      suppressionTimerRef.current = window.setTimeout(() => {
        suppressClickRef.current = false;
        suppressionTimerRef.current = null;
      }, 500);
    }

    if (nextDirection !== expanded) onExpandedChange(nextDirection);
    setDrag({ offset: 0, direction: null, active: false });
  };

  /** 手势被系统中断（例如开始纵向滚动）时立即复位，不改变展开状态。 */
  const handleTouchCancel = (): void => {
    gestureRef.current = null;
    setDrag({ offset: 0, direction: null, active: false });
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
  // 拖动时按实时位移渲染，松手后回到 expanded 对应的固定位移，由 CSS transition 吸附。
  const activeDirection: SwipeDirection = drag.active ? drag.direction : expanded;
  const contentOffset = drag.active ? drag.offset : translateX;
  const moreDirection: SwipeDirection = canEdit || canDelete ? 'left' : canCopy ? 'right' : null;
  return (
    <article
      ref={articleRef}
      data-bill-swipe-row="true"
      className="relative overflow-hidden bg-app-card"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      style={{ touchAction: 'pan-y' }}
    >
      {activeDirection === 'right' && canCopy && (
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

      {activeDirection === 'left' && (canEdit || canDelete) && (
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
        className={cn('group relative z-10', (expanded || drag.active) && 'shadow-sm')}
        style={{
          transform: `translateX(${contentOffset}px)`,
          // pan-y 让纵向滚动仍由浏览器处理，横向位移才交给行操作。
          touchAction: 'pan-y',
          willChange: 'transform',
          transition: drag.active ? 'none' : 'transform 200ms ease-out',
        }}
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
