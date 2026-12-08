/** 锚点使用视口坐标（getBoundingClientRect 的结果子集）。 */
export interface PopoverAnchor {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
}

export interface PopoverPosition {
  top: number;
  left: number;
  placement: 'above' | 'below';
}

/**
 * 计算消息操作浮层的位置。
 *
 * 优先放在气泡上方；上方空间不足时翻到下方，并始终收在视口边缘内。
 * 左右以气泡中心对齐，再按视口宽度钳制，避免小屏贴边溢出。
 */
export function computePopoverPosition(
  anchor: PopoverAnchor,
  viewportWidth: number,
  viewportHeight: number,
  menuWidth = 176,
  menuHeight = 168,
  gap = 8,
): PopoverPosition {
  const centerLeft = anchor.left + anchor.width / 2 - menuWidth / 2;
  const maxLeft = Math.max(gap, viewportWidth - menuWidth - gap);
  const left = Math.min(Math.max(centerLeft, gap), maxLeft);

  const aboveTop = anchor.top - menuHeight - gap;
  const belowTop = anchor.bottom + gap;
  const placement: PopoverPosition['placement'] = aboveTop >= gap ? 'above' : 'below';
  const rawTop = placement === 'above' ? aboveTop : belowTop;
  const maxTop = Math.max(gap, viewportHeight - menuHeight - gap);
  const top = Math.min(Math.max(rawTop, gap), maxTop);

  return { top, left, placement };
}
