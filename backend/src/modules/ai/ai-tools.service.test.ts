import { AccountService } from '../account/account.service';
import type { CategorySummary } from '../category/category.types';
import { CategoryService } from '../category/category.service';
import { LedgerMemberService } from '../ledger-member/ledger-member.service';
import { StatisticsService } from '../statistics/statistics.service';
import { TransactionService } from '../transaction/transaction.service';
import { AiConfig } from './ai.config';
import { AiToolsService } from './ai-tools.service';
import type { AiToolContext } from './ai-tool.types';

function config(): AiConfig {
  return {
    enabled: true,
    allowInsecureLocalhost: false,
    allowProxyFakeIps: false,
    connectTimeoutMs: 15_000,
    firstByteTimeoutMs: 60_000,
    idleTimeoutMs: 60_000,
    totalTimeoutMs: 600_000,
    testTimeoutMs: 20_000,
    modelsMaxBytes: 1_048_576,
    testMaxBytes: 262_144,
    chatMaxBytes: 4_194_304,
    sseEventMaxBytes: 1_048_576,
    heartbeatMs: 15_000,
    toolMaxCalls: 6,
    toolMaxRounds: 3,
    toolMaxResultBytes: 32_768,
    toolTimeoutMs: 8_000,
    toolRateLimitPerMinute: 60,
    toolSearchLimit: 20,
    toolMaxCitations: 10,
    toolMaxPoints: 60,
    rateLimit: {
      chatPerMinute: 20,
      modelsPerMinute: 30,
      testPerMinute: 20,
      toolCallsPerMinute: 60,
    },
  } as unknown as AiConfig;
}

function context(includeNotes = false): AiToolContext {
  return {
    userId: 'user-1',
    includeNotes,
    nextRef: 0,
    citationSeq: 0,
    refs: new Map(),
    ledger: {
      id: 'ledger-1',
      name: '家庭账本',
      currency: 'CNY',
      timezone: 'Asia/Shanghai',
      role: 'OWNER',
      today: '2026-12-08',
      currentMonth: { fromDate: '2026-12-01', toDate: '2026-12-31' },
    },
  };
}

function transaction(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'tx-1',
    ledgerId: 'ledger-1',
    type: 'EXPENSE',
    amountCents: 50_000,
    occurredAt: new Date('2026-12-05T04:00:00.000Z'),
    title: '午餐',
    note: '客户午餐',
    categoryId: 'cat-1',
    accountId: null,
    payerId: null,
    category: { name: '餐饮' },
    account: null,
    payer: null,
    ...overrides,
  };
}

function setup() {
  const statistics = {
    overview: jest.fn(),
    categories: jest.fn(),
    trend: jest.fn(),
    periods: jest.fn(),
  } as unknown as StatisticsService;
  const transactions = {
    list: jest.fn(),
    getDetail: jest.fn(),
  } as unknown as TransactionService;
  const categories = { list: jest.fn() } as unknown as CategoryService;
  const accounts = { list: jest.fn() } as unknown as AccountService;
  const members = { list: jest.fn() } as unknown as LedgerMemberService;
  const service = new AiToolsService(
    config(),
    statistics,
    transactions,
    categories,
    accounts,
    members,
  );
  return { service, statistics, transactions, categories, accounts, members };
}

describe('AiToolsService', () => {
  it('给定本月统计，当执行 overview，则返回元字符串和统计引用', async () => {
    const { service, statistics } = setup();
    (statistics.overview as jest.Mock).mockResolvedValue({
      ledgerId: 'ledger-1',
      range: {
        period: 'MONTH',
        timezone: 'Asia/Shanghai',
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
        startAt: '2026-11-30T16:00:00.000Z',
        endAt: '2026-12-31T16:00:00.000Z',
        granularity: 'DAY',
      },
      totalIncomeCents: 80_000,
      totalExpenseCents: 123_450,
      netCents: -43_450,
      averageDailyExpenseCents: 15_431,
      effectiveDayCount: 8,
      transactionCount: 42,
    });

    const result = await service.execute(
      'get_statistics_overview',
      { range: 'current_month' },
      context(),
    );

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        hasData: true,
        totalExpenseYuan: '1234.50',
        totalIncomeYuan: '800.00',
        netYuan: '-434.50',
        transactionCount: 42,
      },
    });
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({
      target: 'transactions',
      ledgerId: 'ledger-1',
      filters: { startAt: '2026-11-30T16:00:00.000Z', type: null },
    });
  });

  it('给定分类统计，当执行分类工具，则返回分类路径和分类引用', async () => {
    const { service, statistics, categories } = setup();
    (statistics.categories as jest.Mock).mockResolvedValue({
      ledgerId: 'ledger-1',
      type: 'EXPENSE',
      totalCents: 100_000,
      range: {
        period: 'MONTH',
        timezone: 'Asia/Shanghai',
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
        startAt: '2026-11-30T16:00:00.000Z',
        endAt: '2026-12-31T16:00:00.000Z',
        granularity: 'DAY',
      },
      comparisonRange: null,
      items: [
        {
          categoryId: 'cat-1',
          categoryRootId: 'cat-1',
          parentId: null,
          name: '餐饮',
          amountCents: 100_000,
          percentage: 100,
          transactionCount: 3,
          comparison: null,
          drilldown: {
            categoryRootId: 'cat-1',
            from: '2026-11-30T16:00:00.000Z',
            to: '2026-12-31T16:00:00.000Z',
            type: 'EXPENSE',
          },
        },
      ],
    });
    (categories.list as jest.Mock).mockResolvedValue({
      items: [
        {
          id: 'cat-1',
          name: '餐饮',
          parentId: null,
          type: 'EXPENSE',
        },
      ] as CategorySummary[],
      total: 1,
      hasNextPage: false,
    });

    const result = await service.execute(
      'get_category_breakdown',
      { range: 'current_month', type: 'EXPENSE' },
      context(),
    );

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        hasData: true,
        items: [{ name: '餐饮', path: '餐饮', amountYuan: '1000.00' }],
      },
    });
    expect(result.citations[0]).toMatchObject({
      target: 'transactions',
      filters: { categoryRootId: 'cat-1', type: 'EXPENSE' },
    });
  });

  it('给定周期汇总，当执行周期工具，则返回汇总额字符串和引用', async () => {
    const { service, statistics } = setup();
    (statistics.periods as jest.Mock).mockResolvedValue({
      ledgerId: 'ledger-1',
      range: {
        period: 'YEAR',
        timezone: 'Asia/Shanghai',
        fromDate: '2026-01-01',
        toDate: '2026-12-31',
        startAt: '2025-12-31T16:00:00.000Z',
        endAt: '2026-12-31T16:00:00.000Z',
        granularity: 'MONTH',
      },
      summary: {
        totalIncomeCents: 80_000,
        totalExpenseCents: 123_450,
        netCents: -43_450,
        averageDailyExpenseCents: 338,
        effectiveDayCount: 365,
        transactionCount: 42,
      },
      items: [],
    });

    const result = await service.execute(
      'get_period_summary',
      { range: 'current_year' },
      context(),
    );

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        hasData: true,
        summary: {
          totalExpenseYuan: '1234.50',
          totalIncomeYuan: '800.00',
          netYuan: '-434.50',
          transactionCount: 42,
        },
      },
    });
    expect(result.citations).toHaveLength(1);
  });

  it('给定备注关闭，当检索账单，则结果和引用不含备注，但返回 opaque ref', async () => {
    const { service, transactions } = setup();
    (transactions.list as jest.Mock).mockResolvedValue({
      items: [transaction()],
      total: 1,
      page: 1,
      pageSize: 20,
      hasNextPage: false,
    });

    const result = await service.execute(
      'search_transactions',
      { range: 'current_month', keyword: '午餐' },
      context(false),
    );

    const items = (result.envelope as unknown as { data: { items: Array<Record<string, unknown>> } }).data
      .items;
    expect(items[0]).toMatchObject({
      occurredAt: '2026-12-05',
      amountYuan: '500.00',
      categoryName: '餐饮',
    });
    expect(items[0]).not.toHaveProperty('note');
    expect(items[0].ref).toMatch(/^tx_/);
    expect(result.citations).toHaveLength(1);
    expect(transactions.list).toHaveBeenCalledWith(
      'user-1',
      'ledger-1',
      expect.objectContaining({ searchNotes: false, excludeTransfers: true }),
    );
  });

  it('给定备注开启，当检索账单，则返回最多 200 字符备注', async () => {
    const { service, transactions } = setup();
    (transactions.list as jest.Mock).mockResolvedValue({
      items: [transaction({ note: 'a'.repeat(300) })],
      total: 1,
      page: 1,
      pageSize: 20,
      hasNextPage: false,
    });

    const result = await service.execute(
      'search_transactions',
      { range: 'current_month' },
      context(true),
    );

    const items = (result.envelope as unknown as { data: { items: Array<Record<string, unknown>> } }).data
      .items;
    expect(String(items[0].note)).toHaveLength(200);
  });

  it('给定检索结果，当读取详情，则只接受本请求 ref', async () => {
    const { service, transactions } = setup();
    (transactions.list as jest.Mock).mockResolvedValue({
      items: [transaction()],
      total: 1,
      page: 1,
      pageSize: 20,
      hasNextPage: false,
    });
    (transactions.getDetail as jest.Mock).mockResolvedValue(transaction());
    const ctx = context();

    const search = await service.execute(
      'search_transactions',
      { range: 'current_month' },
      ctx,
    );
    const items = (search.envelope as unknown as { data: { items: Array<Record<string, unknown>> } }).data
      .items;
    const ref = String(items[0].ref);
    const detail = await service.execute('get_transaction', { transactionRef: ref }, ctx);

    expect(detail.envelope).toMatchObject({
      ok: true,
      data: { ref, amountYuan: '500.00' },
    });
    expect(detail.citations[0]).toMatchObject({
      target: 'transaction',
      transactionId: 'tx-1',
    });
    expect(
      (
        await service.execute(
          'get_transaction',
          { transactionRef: 'tx_999' },
          ctx,
        )
      ).envelope,
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND_FILTER' } });
  });

  it('给定同名分类，当按名称筛选，则返回候选而不是自动合并', async () => {
    const { service, categories } = setup();
    const categoryItems = [
      {
        id: 'cat-root',
        name: '餐饮',
        parentId: null,
        type: 'EXPENSE',
      },
      {
        id: 'cat-child',
        name: '餐饮',
        parentId: 'cat-root',
        type: 'EXPENSE',
      },
    ] as CategorySummary[];
    (categories.list as jest.Mock).mockResolvedValue({
      items: categoryItems,
      total: 2,
      hasNextPage: false,
    });

    const result = await service.execute(
      'get_statistics_overview',
      { range: 'current_month', categoryName: '餐饮' },
      context(),
    );

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: 'AMBIGUOUS_FILTER' },
    });
    expect((result.envelope as unknown as { error: { candidates: string[] } }).error.candidates).toEqual([
      '餐饮',
      '餐饮/餐饮',
    ]);
  });

  it('给定模型伪造账本字段，当执行工具，则按非法参数拒绝', async () => {
    const { service } = setup();
    const result = await service.execute(
      'get_statistics_overview',
      { range: 'current_month', ledgerId: 'other-ledger' },
      context(),
    );
    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: 'INVALID_ARGUMENT' },
    });
  });

  it('给定名称候选查询，当执行，则只返回名称和路径，不返回内部 ID', async () => {
    const { service, categories } = setup();
    (categories.list as jest.Mock).mockResolvedValue({
      items: [
        {
          id: 'cat-root',
          name: '餐饮',
          parentId: null,
          type: 'EXPENSE',
        },
      ] as CategorySummary[],
      total: 1,
      hasNextPage: false,
    });

    const result = await service.execute(
      'resolve_ledger_names',
      { kind: 'category', query: '餐饮' },
      context(),
    );
    expect(result.envelope).toMatchObject({
      ok: true,
      data: { kind: 'category', candidates: [{ name: '餐饮', path: '餐饮' }] },
    });
    expect(JSON.stringify(result.envelope)).not.toContain('cat-root');
  });
});
