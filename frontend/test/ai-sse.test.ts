// SSE：任意分片、CRLF、多行 data、心跳忽略与强类型事件映射。

import assert from 'node:assert/strict';
import { createSseParser, parseChatEvent } from '../src/lib/ai/sse';

// 常规三事件；心跳注释行必须被忽略。
{
  const parser = createSseParser();
  const events = parser.push(
    ': ping\n\n' +
      'event: meta\ndata: {"model":"deepseek-chat"}\n\n' +
      'event: delta\ndata: {"content":"你好"}\n\n' +
      'event: done\ndata: {"finishReason":"stop"}\n\n',
  );
  assert.deepEqual(events, [
    { event: 'meta', data: '{"model":"deepseek-chat"}' },
    { event: 'delta', data: '{"content":"你好"}' },
    { event: 'done', data: '{"finishReason":"stop"}' },
  ]);
  assert.deepEqual(parser.flush(), []);
}

// 任意分片边界：同一个事件被拆成多段也必须还原。
{
  const parser = createSseParser();
  const first = parser.push('event: delta\ndata: {"content":"复式');
  assert.deepEqual(first, []);
  const second = parser.push('记账"}\n\n');
  assert.deepEqual(second, [{ event: 'delta', data: '{"content":"复式记账"}' }]);
}

// CRLF 与多行 data 合并。
{
  const parser = createSseParser();
  const events = parser.push('event: delta\r\ndata: {"content":"a"}\r\n\r\n');
  assert.deepEqual(events, [{ event: 'delta', data: '{"content":"a"}' }]);
}

// 没有结尾空行时，flush 仍要输出最后一条事件。
{
  const parser = createSseParser();
  assert.deepEqual(parser.push('event: done\ndata: {"finishReason":"length"}'), []);
  assert.deepEqual(parser.flush(), [
    { event: 'done', data: '{"finishReason":"length"}' },
  ]);
}

// 强类型映射：合法事件。
assert.deepEqual(
  parseChatEvent({ event: 'meta', data: '{"model":"deepseek-chat"}' }),
  { type: 'meta', model: 'deepseek-chat' },
);
assert.deepEqual(
  parseChatEvent({ event: 'delta', data: '{"content":"嗨"}' }),
  { type: 'delta', content: '嗨' },
);
assert.deepEqual(
  parseChatEvent({ event: 'done', data: '{"finishReason":"stop"}' }),
  { type: 'done', finishReason: 'stop' },
);
assert.deepEqual(
  parseChatEvent({
    event: 'error',
    data: '{"code":50205,"message":"模型服务暂时不可用","retryAfterSeconds":3,"reason":null}',
  }),
  {
    type: 'error',
    code: 50205,
    message: '模型服务暂时不可用',
    retryAfterSeconds: 3,
    reason: null,
  },
);

// 非法 JSON、空 data、未知事件、缺字段一律丢弃，不能把异常带进渲染层。
assert.equal(parseChatEvent({ event: 'delta', data: '{bad json' }), null);
assert.equal(parseChatEvent({ event: 'delta', data: '' }), null);
assert.equal(parseChatEvent({ event: 'delta', data: '{}' }), null);
assert.equal(parseChatEvent({ event: 'delta', data: '{"content":""}' }), null);
assert.equal(parseChatEvent({ event: 'ping', data: '{}' }), null);
assert.equal(parseChatEvent({ event: 'error', data: '{"message":"x"}' }), null);

// 第八期：账本上下文、工具进度和引用。
assert.deepEqual(
  parseChatEvent({
    event: 'meta',
    data: JSON.stringify({
      model: 'deepseek-chat',
      dataMode: true,
      ledger: { name: '家庭账本', currency: 'CNY', timezone: 'Asia/Shanghai', role: 'OWNER', readonly: true },
    }),
  }),
  {
    type: 'meta',
    model: 'deepseek-chat',
    dataMode: true,
    ledger: { name: '家庭账本', currency: 'CNY', timezone: 'Asia/Shanghai', role: 'OWNER', readonly: true },
  },
);
assert.deepEqual(
  parseChatEvent({ event: 'tool', data: '{"phase":"start","label":"正在查询本月统计…"}' }),
  { type: 'tool', phase: 'start', label: '正在查询本月统计…' },
);
assert.equal(parseChatEvent({ event: 'tool', data: '{"phase":"bad","label":"x"}' }), null);

const done = parseChatEvent({
  event: 'done',
  data: JSON.stringify({
    finishReason: 'stop',
    dataAsOf: '2026-12-08T07:30:00.000Z',
    citations: [
      {
        id: 'cite_1',
        label: '2026 年 12 月支出统计',
        ledgerId: 'ledger-1',
        target: 'transactions',
        filters: {
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2027-01-01T00:00:00.000Z',
          type: 'EXPENSE',
          categoryId: null,
          categoryRootId: null,
          uncategorized: null,
          accountId: null,
          payerId: null,
          keyword: null,
        },
        transactionId: null,
      },
      { id: 1, label: 'bad' },
    ],
  }),
});
assert.equal(done?.type, 'done');
if (done?.type === 'done') {
  assert.equal(done.citations?.length, 1);
  assert.equal(done.citations?.[0]?.target, 'transactions');
  assert.equal(done.dataAsOf, '2026-12-08T07:30:00.000Z');
}

console.log('ai sse parser passed');
