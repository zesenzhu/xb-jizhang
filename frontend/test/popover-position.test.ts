// 消息操作浮层：按触点定位，优先上方、空间不足翻转下方，并钳制在视口内。
import assert from 'node:assert/strict';
import { computePopoverPosition } from '../src/lib/ai/popover-position';

assert.deepEqual(
  computePopoverPosition({ x: 300, y: 500 }, 390, 800, 176, 120, 8),
  { top: 372, left: 206, placement: 'above' },
);

// 触点靠近顶部时翻到下方。
assert.deepEqual(
  computePopoverPosition({ x: 300, y: 60 }, 390, 800, 176, 120, 8),
  { top: 68, left: 206, placement: 'below' },
);

// 靠右/靠左时水平内收。
assert.deepEqual(
  computePopoverPosition({ x: 380, y: 500 }, 390, 800, 176, 120, 8),
  { top: 372, left: 206, placement: 'above' },
);
assert.equal(
  computePopoverPosition({ x: 0, y: 500 }, 390, 800, 176, 120, 8).left,
  8,
);

// 触点靠近底部且上方也放不下时，仍要收在视口内。
assert.equal(
  computePopoverPosition({ x: 200, y: 790 }, 390, 800, 176, 120, 8).top,
  662,
);

console.log('popover position passed');
