/** 长按/右键的位置，使用视口坐标（clientX/clientY）。 */
export interface PopoverAnchor {
  x: number;
  y: number;
}

export interface PopoverPosition {
  top: number;
  left: number;
  placement: 'above' | 'below';
}

/**
 * 计算消息操作浮层的位置。
 *
 * 以长按点为中心水平对齐，优先显示在触点上方；上方空间不足时翻到下方。
 * 最终位置会按视口边缘钳制，避免小屏或贴边气泡把菜单挤出屏幕。
 */
export function computePopoverPosition(
  anchor: PopoverAnchor,
  viewportWidth: number,
  viewportHeight: number,
  menuWidth = 176,
  menuHeight = 120,
  gap = 8,
): PopoverPosition {
  const maxLeft = Math.max(gap, viewportWidth - menuWidth - gap);
  const left = Math.min(Math.max(anchor.x - menuWidth / 2, gap), maxLeft);

  const aboveTop = anchor.y - menuHeight - gap;
  const placement: PopoverPosition['placement'] = aboveTop >= gap ? 'above' : 'below';
  const rawTop = placement === 'above' ? aboveTop : anchor.y + gap;
  const maxTop = Math.max(gap, viewportHeight - menuHeight - gap);
  const top = Math.min(Math.max(rawTop, gap), maxTop);

  return { top, left, placement };
}
