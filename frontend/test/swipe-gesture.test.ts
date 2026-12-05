import assert from 'node:assert/strict';
import { offsetForSwipe, resolveSwipeDirection } from '../src/lib/bill/swipe-gesture';

assert.equal(resolveSwipeDirection(200, 100, 260, 105, 400), 'right');
assert.equal(resolveSwipeDirection(200, 100, 130, 105, 400), 'left');
assert.equal(resolveSwipeDirection(200, 100, 230, 105, 400), null, '短距离不应展开操作');
assert.equal(resolveSwipeDirection(200, 100, 280, 180, 400), null, '纵向滚动优先');
assert.equal(resolveSwipeDirection(10, 100, 100, 100, 400), null, '屏幕边缘手势不应抢占系统返回');
assert.equal(offsetForSwipe('right'), 96);
assert.equal(offsetForSwipe('left'), -160);
assert.equal(offsetForSwipe(null), 0);

console.log('swipe gesture contract passed');
