// 消息操作浮层：优先上方、空间不足翻转下方，并钳制在视口内。
import assert from 'node:assert/strict';
import { computePopoverPosition } from '../src/lib/ai/popover-position';

const anchor = { top: 500, bottom: 560, left: 200, right: 400, width: 200 };

assert.deepEqual(
  computePopoverPosition(anchor, 390, 800, 176, 168, 8),
  { top: 324, left: 206, placement: 'above' },
);

// 上方空间不足时翻到下方。
assert.deepEqual(
  computePopoverPosition({ ...anchor, top: 60, bottom: 120 }, 390, 800),
  { top: 128, left: 206, placement: 'below' },
);

// 靠右/靠左时水平内收。
assert.deepEqual(
  computePopoverPosition({ ...anchor, left: 360, right: 380, width: 20 }, 390, 800),
  { top: 324, left: 206, placement: 'above' },
);
assert.deepEqual(
  computePopoverPosition({ ...anchor, left: 0, right: 20, width: 20 }, 390, 800).left,
  8,
);

console.log('popover position passed');
