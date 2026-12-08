// API 基址：缺省 /api、末尾斜杠归一，保证 Axios 与 SSE 使用同一地址。

import assert from 'node:assert/strict';
import { resolveApiBaseUrl } from '../src/lib/api/api-base';

// 空值回退到同源 /api，并去掉末尾斜杠，避免拼出 //ai/chat。
assert.equal(resolveApiBaseUrl(''), '/api');
assert.equal(resolveApiBaseUrl('   '), '/api');
assert.equal(resolveApiBaseUrl('  /api/  '), '/api');

// 本地开发直连后端时保留绝对地址；Axios 与 SSE 必须得到同一个 base。
assert.equal(resolveApiBaseUrl('http://localhost:8091/api'), 'http://localhost:8091/api');
assert.equal(resolveApiBaseUrl('http://localhost:8091/api/'), 'http://localhost:8091/api');
assert.equal(
  resolveApiBaseUrl('https://jizhang.example.com/api/'),
  'https://jizhang.example.com/api',
);

// 不传参时读取 NEXT_PUBLIC_API_URL，缺省回退 /api。
const original = process.env.NEXT_PUBLIC_API_URL;
process.env.NEXT_PUBLIC_API_URL = 'http://localhost:8091/api/';
assert.equal(resolveApiBaseUrl(), 'http://localhost:8091/api');
delete process.env.NEXT_PUBLIC_API_URL;
assert.equal(resolveApiBaseUrl(), '/api');
if (original !== undefined) process.env.NEXT_PUBLIC_API_URL = original;

console.log('api base url passed');
