// 版本展示：tag 已带 v 时不重复，普通 package 版本补 v，空值兜底。
import assert from 'node:assert/strict';
import { formatVersionLabel } from '../src/lib/version';

assert.equal(formatVersionLabel('2.0.0'), 'v2.0.0');
assert.equal(formatVersionLabel('v2.1.0'), 'v2.1.0');
assert.equal(formatVersionLabel('  v2.1.0  '), 'v2.1.0');
assert.equal(formatVersionLabel(''), 'v0.0.0');
assert.equal(formatVersionLabel('   '), 'v0.0.0');

console.log('version label passed');
