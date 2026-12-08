import assert from 'node:assert/strict';
import {
  clampSwipeOffset,
  offsetForSwipe,
  resolveSwipeDirection,
  resolveSwipeRelease,
} from '../src/lib/bill/swipe-gesture';

assert.equal(resolveSwipeDirection(200, 100, 260, 105, 400), 'right');
assert.equal(resolveSwipeDirection(200, 100, 130, 105, 400), 'left');
assert.equal(resolveSwipeDirection(200, 100, 230, 105, 400), null, '短距离不应展开操作');
assert.equal(resolveSwipeDirection(200, 100, 280, 180, 400), null, '纵向滚动优先');
assert.equal(resolveSwipeDirection(10, 100, 100, 100, 400), null, '屏幕边缘手势不应抢占系统返回');
assert.equal(offsetForSwipe('right'), 96);
assert.equal(offsetForSwipe('left'), -160);
assert.equal(offsetForSwipe(null), 0);

console.log('swipe gesture contract passed');

// 拖动位移：操作区内跟手，超出后阻尼，没有可用操作的方向不移动。
assert.equal(clampSwipeOffset(40, { left: 160, right: 96 }), 40);
assert.equal(clampSwipeOffset(-120, { left: 160, right: 96 }), -120);
assert.equal(clampSwipeOffset(140, { left: 160, right: 96 }), 96 + (140 - 96) * 0.2);
assert.equal(clampSwipeOffset(-200, { left: 160, right: 96 }), -160 + (-200 + 160) * 0.2);
assert.equal(clampSwipeOffset(30, { left: 160, right: 0 }), 0);
assert.equal(clampSwipeOffset(-30, { left: 0, right: 96 }), 0);

// 松手吸附：超过 40% 展开，否则关闭。
assert.equal(resolveSwipeRelease(96, { left: 160, right: 96 }), 'right');
assert.equal(resolveSwipeRelease(30, { left: 160, right: 96 }), null);
assert.equal(resolveSwipeRelease(-160, { left: 160, right: 96 }), 'left');
assert.equal(resolveSwipeRelease(-60, { left: 160, right: 96 }), null);
assert.equal(resolveSwipeRelease(-10, { left: 0, right: 96 }), null);

console.log('swipe drag and release passed');
