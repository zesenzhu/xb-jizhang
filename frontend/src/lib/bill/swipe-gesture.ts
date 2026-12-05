export type SwipeDirection = 'left' | 'right' | null;

export interface SwipeGestureOptions {
  minDistance?: number;
  directionRatio?: number;
  edgeInset?: number;
}

/** 只识别横向展开意图；纵向滚动、边缘系统返回和短距离拖动都返回 null。 */
export function resolveSwipeDirection(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  viewportWidth: number,
  options: SwipeGestureOptions = {},
): SwipeDirection {
  const minDistance = options.minDistance ?? 48;
  const directionRatio = options.directionRatio ?? 1.3;
  const edgeInset = options.edgeInset ?? 24;
  if (startX <= edgeInset || startX >= viewportWidth - edgeInset) return null;

  const deltaX = endX - startX;
  const deltaY = endY - startY;
  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);
  if (absX < minDistance || absX < absY * directionRatio) return null;
  return deltaX > 0 ? 'right' : 'left';
}

export function offsetForSwipe(direction: SwipeDirection, manageActionCount = 2): number {
  if (direction === 'right') return 96;
  if (direction === 'left') return -manageActionCount * 80;
  return 0;
}
