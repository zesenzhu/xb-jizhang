// Base URL 归一：协议、本机 http、路径补全、拒绝账号密码/查询串/片段。

import assert from 'node:assert/strict';
import {
  normalizeBaseUrl,
  previewModelsUrl,
} from '../src/lib/ai/normalize-base-url';

assert.deepEqual(normalizeBaseUrl(''), { ok: false, code: 'EMPTY' });
assert.deepEqual(normalizeBaseUrl('   '), { ok: false, code: 'EMPTY' });
assert.deepEqual(normalizeBaseUrl('api.example.com'), { ok: false, code: 'INVALID_URL' });
assert.deepEqual(normalizeBaseUrl('ftp://api.example.com'), { ok: false, code: 'INVALID_URL' });
assert.deepEqual(
  normalizeBaseUrl('https://user:pass@api.example.com'),
  { ok: false, code: 'CREDENTIALS' },
);
assert.deepEqual(
  normalizeBaseUrl('https://api.example.com?token=1'),
  { ok: false, code: 'QUERY_OR_HASH' },
);
assert.deepEqual(
  normalizeBaseUrl('https://api.example.com#section'),
  { ok: false, code: 'QUERY_OR_HASH' },
);

// 空路径补 /v1；已有路径不重复拼接；末尾斜杠被去掉。
assert.deepEqual(normalizeBaseUrl('https://api.example.com'), {
  ok: true,
  baseUrl: 'https://api.example.com/v1',
});
assert.deepEqual(normalizeBaseUrl('  https://api.example.com/  '), {
  ok: true,
  baseUrl: 'https://api.example.com/v1',
});
assert.deepEqual(normalizeBaseUrl('https://api.example.com/v1/'), {
  ok: true,
  baseUrl: 'https://api.example.com/v1',
});
assert.deepEqual(normalizeBaseUrl('https://api.example.com/gateway'), {
  ok: true,
  baseUrl: 'https://api.example.com/gateway',
});

// 生产默认不允许 http；开发环境只放行本机回环地址。
assert.deepEqual(normalizeBaseUrl('http://api.example.com', { allowInsecureLocalhost: true }), {
  ok: false,
  code: 'INSECURE_PROTOCOL',
});
assert.deepEqual(normalizeBaseUrl('http://localhost:8080', { allowInsecureLocalhost: false }), {
  ok: false,
  code: 'INSECURE_PROTOCOL',
});
assert.deepEqual(normalizeBaseUrl('http://localhost:8080', { allowInsecureLocalhost: true }), {
  ok: true,
  baseUrl: 'http://localhost:8080/v1',
});
assert.deepEqual(normalizeBaseUrl('http://127.0.0.1:11434/v1', { allowInsecureLocalhost: true }), {
  ok: true,
  baseUrl: 'http://127.0.0.1:11434/v1',
});

assert.equal(previewModelsUrl('https://api.example.com/v1'), 'https://api.example.com/v1/models');

console.log('ai base url normalize passed');
