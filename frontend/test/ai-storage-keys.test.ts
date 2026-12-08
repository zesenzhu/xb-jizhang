// IndexedDB 键：会话与消息按用户、会话、消息三级隔离。

import assert from 'node:assert/strict';
import { aiMessageStorageKey, aiSessionStorageKey } from '../src/lib/offline/ai-storage';

// 会话与消息的本地键必须同时包含用户、会话和消息，避免跨账号或跨会话串数据。
assert.equal(aiSessionStorageKey('user-1', 'session-1'), 'user-1:session-1');
assert.equal(aiMessageStorageKey('user-1', 'session-1', 'message-1'), 'user-1:session-1:message-1');

assert.notEqual(
  aiSessionStorageKey('user-1', 'session-1'),
  aiSessionStorageKey('user-2', 'session-1'),
);
assert.notEqual(
  aiMessageStorageKey('user-1', 'session-1', 'message-1'),
  aiMessageStorageKey('user-1', 'session-2', 'message-1'),
);
assert.notEqual(
  aiMessageStorageKey('user-1', 'session-1', 'message-1'),
  aiMessageStorageKey('user-1', 'session-1', 'message-2'),
);
assert.match(aiMessageStorageKey('u', 's', 'm'), /^u:s:m$/);

console.log('ai storage keys passed');
