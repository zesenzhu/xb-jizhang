// 上限与标题：输入字数、20 条/12000 字符上下文、会话标题截断。

import assert from 'node:assert/strict';
import {
  AI_CONTEXT_MAX_CHARS,
  AI_CONTEXT_MAX_MESSAGES,
  AI_INPUT_MAX_CHARS,
  buildChatContext,
  countCharacters,
  isWithinInputLimit,
  remainingInputCharacters,
  toChatRequestMessages,
} from '../src/lib/ai/limits';
import { buildSessionTitle } from '../src/lib/ai/session-title';
import {
  AI_LEDGER_CONSENT_VERSION,
  hasValidLedgerConsent,
} from '../src/lib/ai/consent';

assert.equal(AI_INPUT_MAX_CHARS, 4000);
assert.equal(AI_CONTEXT_MAX_MESSAGES, 20);
assert.equal(AI_CONTEXT_MAX_CHARS, 12000);

// 按码点计数：emoji 只算一个字符。
assert.equal(countCharacters('😀😀'), 2);
assert.equal(countCharacters('你好'), 2);
assert.equal(isWithinInputLimit('a'.repeat(4000)), true);
assert.equal(isWithinInputLimit('a'.repeat(4001)), false);
assert.equal(remainingInputCharacters('a'.repeat(3995)), 5);

// 超过 20 条时从最早的开始省略。
const many = Array.from({ length: 25 }, (_, index) => ({
  role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
  content: `消息 ${index}`,
}));
const limitedByCount = buildChatContext(many);
assert.equal(limitedByCount.messages.length, 20);
assert.equal(limitedByCount.omittedCount, 5);
assert.equal(limitedByCount.messages[0]?.content, '消息 5');
assert.equal(limitedByCount.messages[19]?.content, '消息 24');

// 超过字符上限时同样从最早省略；最后一条必须保留。
const longMessages = [
  { role: 'user' as const, content: 'a'.repeat(5000) },
  { role: 'assistant' as const, content: 'b'.repeat(5000) },
  { role: 'user' as const, content: 'c'.repeat(5000) },
];
const limitedByChars = buildChatContext(longMessages);
assert.equal(limitedByChars.messages.length, 2);
assert.equal(limitedByChars.omittedCount, 1);
assert.equal(limitedByChars.messages[1]?.content, 'c'.repeat(5000));

// 最后一条即使超出字符上限也不能被丢掉（输入上限保证不会发生）。
const singleOversize = buildChatContext([{ role: 'user', content: 'x'.repeat(13000) }]);
assert.equal(singleOversize.messages.length, 1);

// 失败/停止留下的空助手消息不能进入请求上下文。
const withEmpty = [
  { role: 'user' as const, content: '第一问' },
  { role: 'assistant' as const, content: '' },
  { role: 'assistant' as const, content: '   ' },
  { role: 'user' as const, content: '第二问' },
];
const filtered = buildChatContext(withEmpty);
assert.deepEqual(filtered.messages, [
  { role: 'user', content: '第一问' },
  { role: 'user', content: '第二问' },
]);
assert.equal(filtered.omittedCount, 0);

assert.deepEqual(toChatRequestMessages([{ role: 'user', content: '你好' }]), [
  { role: 'user', content: '你好' },
]);

// 会话标题：合并空白、20 字截断、空内容回退。
assert.equal(buildSessionTitle(null), '新对话');
assert.equal(buildSessionTitle('   '), '新对话');
assert.equal(buildSessionTitle('  帮我   写一条\n记账备注 '), '帮我 写一条 记账备注');
assert.equal(buildSessionTitle('一二三四五六七八九十一二三四五六七八九十超出'), '一二三四五六七八九十一二三四五六七八九十');
assert.equal(Array.from(buildSessionTitle('😀'.repeat(25))).length, 20);

// 第八期账本数据同意独立于第七期通用同意，版本升级需要重新确认。
assert.equal(
  hasValidLedgerConsent({
    userId: 'user-1',
    version: '2026-12-07',
    agreedAt: '2026-12-07T00:00:00.000Z',
    ledgerVersion: AI_LEDGER_CONSENT_VERSION,
    ledgerAgreedAt: '2026-12-08T00:00:00.000Z',
  }),
  true,
);
assert.equal(
  hasValidLedgerConsent({
    userId: 'user-1',
    version: '2026-12-07',
    agreedAt: '2026-12-07T00:00:00.000Z',
    ledgerVersion: '2026-01-01',
  }),
  false,
);
assert.equal(hasValidLedgerConsent(null), false);

console.log('ai limits and title passed');
