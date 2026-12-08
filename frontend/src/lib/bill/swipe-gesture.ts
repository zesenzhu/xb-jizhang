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

export interface SwipeLimits {
  /** 左侧操作区总宽度（正数）。 */
  left: number;
  /** 右侧操作区宽度（正数）。 */
  right: number;
}

/**
 * 限制拖动位移，超出操作区后只保留少量阻尼，避免整行被拖飞。
 */
export function clampSwipeOffset(
  offset: number,
  limits: SwipeLimits,
  resistance = 0.2,
): number {
  // 该方向没有可用操作时不产生任何位移，避免“能拖动但没有按钮”。
  if (offset > 0 && limits.right <= 0) return 0;
  if (offset < 0 && limits.left <= 0) return 0;
  if (offset > limits.right) return limits.right + (offset - limits.right) * resistance;
  if (offset < -limits.left) return -limits.left + (offset + limits.left) * resistance;
  return offset;
}

/**
 * 松手后的吸附方向：超过操作区宽度的 40% 视为打开，否则收回。
 * 返回 null 表示回到关闭态。
 */
export function resolveSwipeRelease(
  offset: number,
  limits: SwipeLimits,
  openRatio = 0.4,
): SwipeDirection {
  if (limits.right > 0 && offset >= limits.right * openRatio) return 'right';
  if (limits.left > 0 && offset <= -limits.left * openRatio) return 'left';
  return null;
}
