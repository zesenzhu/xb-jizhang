// 引用 → 账本页下钻 URL；单笔引用保留 billId，非法值忽略。
import assert from 'node:assert/strict';
import { buildCitationUrl, readBillIdParam } from '../src/lib/ai/citation';
import type { AiCitation } from '../src/lib/api/ai-types';

const baseFilters: AiCitation['filters'] = {
  startAt: '2026-12-01T00:00:00.000Z',
  endAt: '2027-01-01T00:00:00.000Z',
  type: 'EXPENSE',
  categoryId: null,
  categoryRootId: null,
  uncategorized: null,
  accountId: null,
  payerId: null,
  keyword: '咖啡',
};

const listCitation: AiCitation = {
  id: 'c1',
  label: '2026 年 12 月支出统计',
  ledgerId: 'ledger-1',
  target: 'transactions',
  filters: baseFilters,
  transactionId: null,
};
assert.equal(
  buildCitationUrl(listCitation),
  '/user?startAt=2026-12-01T00%3A00%3A00.000Z&endAt=2027-01-01T00%3A00%3A00.000Z&type=EXPENSE&keyword=%E5%92%96%E5%95%A1',
);

const transactionCitation: AiCitation = {
  ...listCitation,
  id: 'c2',
  target: 'transaction',
  transactionId: '7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab',
};
assert.match(buildCitationUrl(transactionCitation), /billId=7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab/);

assert.equal(
  buildCitationUrl({ ...transactionCitation, transactionId: 'not-a-uuid' }),
  buildCitationUrl(listCitation),
);

const transactionWithoutRange: AiCitation = {
  ...transactionCitation,
  filters: { ...baseFilters, startAt: null, endAt: null },
};
assert.equal(
  buildCitationUrl(transactionWithoutRange),
  '/user?billId=7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab',
);

assert.equal(readBillIdParam('7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab'), '7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab');
assert.equal(readBillIdParam('bad'), null);

console.log('citation url passed');
