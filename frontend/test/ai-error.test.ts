// 错误映射：后端业务码与客户端异常到用户文案、动作和是否可重试。

import assert from 'node:assert/strict';
import {
  extractApiErrorDetail,
  mapAiError,
  sanitizeAiDetail,
} from '../src/lib/ai/ai-error';

// 40001 字段校验错误不能落到“未知错误”。
assert.equal(mapAiError({ code: 40001 }).kind, 'invalid-request');
assert.match(mapAiError({ code: 40001 }).message, /校验|检查输入/);

// 从 details/fields 中提取一行原因，兼容两种校验错误结构。
assert.equal(
  extractApiErrorDetail({ details: ['messages.1.content must be longer than or equal to 1 characters'] }),
  'messages.1.content must be longer than or equal to 1 characters',
);
assert.equal(
  extractApiErrorDetail({ fields: { password: ['密码长度不符合要求'] } }),
  '密码长度不符合要求',
);
assert.equal(extractApiErrorDetail(null), null);
assert.equal(extractApiErrorDetail({ details: [] }), null);
assert.equal(extractApiErrorDetail({ details: [123] }), null);

// 业务码映射到“标题 + 说明 + 动作”。
assert.equal(mapAiError({ code: 50201 }).kind, 'key-invalid');
assert.equal(mapAiError({ code: 50201 }).action, '去设置更换 Key');
assert.equal(mapAiError({ code: 50202 }).kind, 'models-unsupported');
assert.equal(mapAiError({ code: 50203 }).kind, 'model-missing');
assert.equal(mapAiError({ code: 50204, reason: 'context_length' }).kind, 'context-too-long');
assert.equal(mapAiError({ code: 50204, reason: 'content_filter' }).kind, 'content-filtered');
assert.equal(mapAiError({ code: 50204, reason: 'invalid_request' }).kind, 'invalid-request');
assert.equal(mapAiError({ code: 50205 }).kind, 'server-error');
assert.equal(mapAiError({ code: 50206 }).kind, 'bad-response');
assert.equal(mapAiError({ code: 50207 }).kind, 'empty-response');
assert.equal(mapAiError({ code: 50208 }).kind, 'response-too-large');
assert.equal(mapAiError({ code: 50209 }).kind, 'redirect');
assert.equal(mapAiError({ code: 50210 }).kind, 'unreachable');
assert.equal(mapAiError({ code: 50211 }).kind, 'interrupted');
assert.equal(mapAiError({ code: 50301 }).kind, 'disabled');
assert.equal(mapAiError({ code: 40101 }).kind, 'session-expired');
assert.equal(mapAiError({ code: 40071 }).kind, 'invalid-base-url');
assert.equal(mapAiError({ code: 40072 }).kind, 'invalid-base-url');
assert.equal(mapAiError({ code: 40073 }).kind, 'invalid-base-url');
assert.equal(mapAiError({ code: 40074 }).kind, 'invalid-message');
assert.equal(mapAiError({ code: 41301 }).kind, 'request-too-large');

// 限流带等待秒数时，文案包含具体秒数；没有则不编造。
assert.match(mapAiError({ code: 42902, retryAfterSeconds: 37 }).message, /37 秒后重试/);
assert.match(mapAiError({ code: 42901 }).message, /稍后重试/);

// 内容过滤优先展示后端 detail（已截断）。
assert.match(
  mapAiError({ code: 50204, reason: 'content_filter', detail: '该请求被安全策略拒绝' }).message,
  /安全策略/,
);
assert.equal(sanitizeAiDetail('  a\n\nb  '), 'a b');
assert.equal(sanitizeAiDetail('x'.repeat(300))?.length, 120);

// 客户端异常优先于业务码。
assert.equal(mapAiError({ kind: 'offline', code: 50205 }).kind, 'offline');
assert.equal(mapAiError({ kind: 'storage' }).kind, 'storage');
assert.equal(mapAiError({ kind: 'network' }).retryable, true);
assert.equal(mapAiError({ kind: 'connect-timeout' }).kind, 'connect-timeout');
assert.equal(mapAiError({ kind: 'first-byte-timeout' }).kind, 'first-byte-timeout');
assert.equal(mapAiError({ kind: 'idle-timeout' }).kind, 'idle-timeout');
assert.equal(mapAiError({ kind: 'interrupted' }).kind, 'interrupted');

// 超时业务码。
assert.equal(mapAiError({ code: 50401 }).kind, 'connect-timeout');
assert.equal(mapAiError({ code: 50402 }).kind, 'first-byte-timeout');
assert.equal(mapAiError({ code: 50403 }).kind, 'idle-timeout');
assert.equal(mapAiError({ code: 50404 }).kind, 'total-timeout');

// 未知错误保留一行脱敏说明。
assert.equal(mapAiError({ code: 99999 }).kind, 'unknown');
assert.match(mapAiError({ code: 99999, detail: '网关错误' }).message, /网关错误/);

// 文案里不得出现占位符或未翻译的 "undefined"。
for (const input of [{ code: 50201 }, { kind: 'network' as const }, { code: 42902 }]) {
  const display = mapAiError(input);
  assert.ok(display.title.length > 0);
  assert.ok(display.message.length > 0);
  assert.ok(!display.message.includes('undefined'));
}

console.log('ai error mapping passed');
