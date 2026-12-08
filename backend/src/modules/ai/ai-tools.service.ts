import { Injectable } from '@nestjs/common';
import type { AccountSummary } from '../account/account.types';
import { AccountService } from '../account/account.service';
import type { CategorySummary } from '../category/category.types';
import { CategoryService } from '../category/category.service';
import { LedgerMemberService } from '../ledger-member/ledger-member.service';
import type { LedgerMemberSummary } from '../ledger-member/ledger-member.types';
import type {
  PeriodStatisticsOverview,
  StatisticsCategories,
  StatisticsPeriods,
  StatisticsQuery,
  StatisticsTrend,
} from '../statistics/statistics.types';
import { StatisticsService } from '../statistics/statistics.service';
import type { TransactionSummary } from '../transaction/transaction.types';
import { TransactionService } from '../transaction/transaction.service';
import { AiConfig } from './ai.config';
import { formatLocalDate, formatYuan } from './ai-amount';
import {
  parseResolveNamesArgs,
  parseSearchArgs,
  parseStatisticsArgs,
  parseTransactionRef,
  type ResolvedToolRange,
  type ToolFilterArgs,
} from './ai-tool-args';
import { AI_TOOL_DEFINITIONS, AI_TOOL_NAMES } from './ai-tools.registry';
import {
  AiToolArgumentError,
  type AiToolContext,
  type AiToolEnvelope,
  type AiToolExecution,
  type AiToolName,
} from './ai-tool.types';
import type { AiCitation } from './ai.types';

interface ResolvedFilters {
  type?: 'EXPENSE' | 'INCOME';
  categoryId?: string;
  categoryRootId?: string;
  accountId?: string;
  payerId?: string;
  keyword?: string;
}

interface ToolData {
  envelope: AiToolEnvelope;
  citations: AiCitation[];
}

/**
 * 账本只读工具执行器。
 *
 * 所有数据都通过现有业务 Service 读取，不直接访问 Prisma；模型可见结果不包含
 * 账本 ID、用户 ID、账单 ID 或内部资源 ID，引用单独返回给前端。
 */
@Injectable()
export class AiToolsService {
  constructor(
    private readonly config: AiConfig,
    private readonly statisticsService: StatisticsService,
    private readonly transactionService: TransactionService,
    private readonly categoryService: CategoryService,
    private readonly accountService: AccountService,
    private readonly memberService: LedgerMemberService,
  ) {}

  /** 返回固定工具清单；新增工具必须同步参数校验、名称白名单和权限测试。 */
  getDefinitions() {
    return AI_TOOL_DEFINITIONS;
  }

  /** 执行一个白名单工具；可恢复参数错误转成结构化工具结果。 */
  async execute(
    name: AiToolName,
    args: unknown,
    context: AiToolContext,
  ): Promise<AiToolExecution> {
    const label = this.labelFor(name);
    const doneLabel = this.doneLabelFor(name);
    try {
      if (!AI_TOOL_NAMES.has(name)) {
        throw new AiToolArgumentError('UNKNOWN_TOOL', '不支持的查询工具');
      }
      const result = await this.executeKnown(name, args, context);
      return {
        envelope: this.limitResult(result.envelope),
        citations: result.citations,
        label,
        doneLabel,
      };
    } catch (error) {
      if (error instanceof AiToolArgumentError) {
        return {
          envelope: {
            ok: false,
            error: {
              code: error.code,
              message: error.message,
              ...(error.candidates ? { candidates: error.candidates } : {}),
            },
          },
          citations: [],
          label,
          doneLabel: '查询条件需要确认',
        };
      }
      throw error;
    }
  }

  private async executeKnown(
    name: AiToolName,
    args: unknown,
    context: AiToolContext,
  ): Promise<ToolData> {
    switch (name) {
      case 'get_ledger_context':
        return this.getLedgerContext(context);
      case 'get_statistics_overview':
        return this.getOverview(args, context);
      case 'get_category_breakdown':
        return this.getCategories(args, context);
      case 'get_trend':
        return this.getTrend(args, context);
      case 'get_period_summary':
        return this.getPeriodSummary(args, context);
      case 'search_transactions':
        return this.searchTransactions(args, context);
      case 'get_transaction':
        return this.getTransaction(args, context);
      case 'resolve_ledger_names':
        return this.resolveNames(args, context);
    }
  }

  private getLedgerContext(context: AiToolContext): ToolData {
    return {
      envelope: {
        ok: true,
        truncated: false,
        data: {
          name: context.ledger.name,
          currency: context.ledger.currency,
          timezone: context.ledger.timezone,
          role: context.ledger.role,
          today: context.ledger.today,
          currentMonth: context.ledger.currentMonth,
        },
      },
      citations: [],
    };
  }

  private async getOverview(
    args: unknown,
    context: AiToolContext,
  ): Promise<ToolData> {
    const { range, filters } = parseStatisticsArgs(args, {
      timezone: context.ledger.timezone,
      today: context.ledger.today,
    });
    const resolved = await this.resolveFilters(filters, context);
    const result = (await this.statisticsService.overview(
      context.userId,
      context.ledger.id,
      this.statisticsQuery(range, resolved, context.includeNotes),
    )) as PeriodStatisticsOverview;
    const hasData = result.transactionCount > 0;
    const envelope: AiToolEnvelope = {
      ok: true,
      truncated: false,
      data: {
        hasData,
        range: this.rangeData(range),
        totalIncomeYuan: formatYuan(result.totalIncomeCents),
        totalExpenseYuan: formatYuan(result.totalExpenseCents),
        netYuan: formatYuan(result.netCents),
        averageDailyExpenseYuan: formatYuan(result.averageDailyExpenseCents),
        transactionCount: result.transactionCount,
      },
    };
    return {
      envelope,
      citations: hasData
        ? [
            this.citation(
              context,
              `${range.label}${this.typeLabel(resolved.type)}统计`,
              'transactions',
              this.citationFilters(range, resolved),
            ),
          ]
        : [],
    };
  }

  private async getCategories(
    args: unknown,
    context: AiToolContext,
  ): Promise<ToolData> {
    const { range, filters } = parseStatisticsArgs(
      args,
      { timezone: context.ledger.timezone, today: context.ledger.today },
      { requireType: true, extraKeys: ['categoryLevel', 'sortBy'] },
    );
    const extra = args as Record<string, unknown>;
    const categoryLevel =
      extra.categoryLevel === 'ROOT' || extra.categoryLevel === 'CHILD'
        ? extra.categoryLevel
        : undefined;
    const sortBy =
      extra.sortBy === 'AMOUNT' || extra.sortBy === 'PERCENTAGE'
        ? extra.sortBy
        : undefined;
    const resolved = await this.resolveFilters(filters, context);
    const query: StatisticsQuery = {
      ...this.statisticsQuery(range, resolved, context.includeNotes),
      ...(categoryLevel ? { categoryLevel } : {}),
      ...(sortBy ? { sortBy } : {}),
    };
    const result = (await this.statisticsService.categories(
      context.userId,
      context.ledger.id,
      query,
    )) as StatisticsCategories;
    await this.loadCategories(context);
    const items = result.items.slice(0, 20).map((item) => ({
      name: item.name,
      path: this.categoryPath(item.categoryId, context),
      amountYuan: formatYuan(item.amountCents),
      percentage: item.percentage,
      transactionCount: item.transactionCount,
      comparison: item.comparison
        ? {
            amountYuan: formatYuan(item.comparison.amountCents),
            amountDeltaYuan: formatYuan(item.comparison.amountDeltaCents),
            percentagePointDelta: item.comparison.percentagePointDelta,
          }
        : null,
    }));
    const citations = result.items.slice(0, 5).map((item) => {
      const drilldown = item.drilldown;
      return this.citation(
        context,
        `${range.label}「${item.name}」${this.typeLabel(result.type)}统计`,
        'transactions',
        {
          startAt: drilldown.from,
          endAt: drilldown.to,
          type: drilldown.type,
          categoryId: drilldown.categoryId ?? null,
          categoryRootId: drilldown.categoryRootId ?? null,
          uncategorized: drilldown.uncategorized ?? null,
          accountId: null,
          payerId: null,
          keyword: null,
        },
      );
    });
    return {
      envelope: {
        ok: true,
        truncated: result.items.length > items.length,
        data: {
          hasData: result.items.length > 0,
          range: this.rangeData(range),
          type: result.type,
          totalYuan: formatYuan(result.totalCents),
          items,
        },
      },
      citations: result.items.length > 0 ? citations : [],
    };
  }

  private async getTrend(
    args: unknown,
    context: AiToolContext,
  ): Promise<ToolData> {
    const record = args as Record<string, unknown>;
    const { range, filters } = parseStatisticsArgs(
      args,
      { timezone: context.ledger.timezone, today: context.ledger.today },
      { extraKeys: ['metric', 'granularity'] },
    );
    const metric =
      record.metric === 'INCOME' || record.metric === 'NET' || record.metric === 'EXPENSE'
        ? record.metric
        : 'EXPENSE';
    const granularity =
      record.granularity === 'DAY' ||
      record.granularity === 'MONTH' ||
      record.granularity === 'YEAR'
        ? record.granularity
        : undefined;
    const resolved = await this.resolveFilters(filters, context);
    const result = (await this.statisticsService.trend(
      context.userId,
      context.ledger.id,
      {
        ...this.statisticsQuery(range, resolved, context.includeNotes),
        metric,
        ...(granularity ? { granularity } : {}),
      },
    )) as StatisticsTrend;
    const items = result.items.slice(0, this.config.toolMaxPoints).map((item) => ({
      fromDate: item.fromDate,
      toDate: item.toDate,
      valueYuan: formatYuan(item.valueCents),
      expenseYuan: formatYuan(item.expenseCents),
      incomeYuan: formatYuan(item.incomeCents),
      transactionCount: item.transactionCount,
    }));
    const peak = [...result.items].sort((a, b) => b.valueCents - a.valueCents)[0];
    return {
      envelope: {
        ok: true,
        truncated: result.items.length > items.length,
        data: {
          hasData: result.hasData,
          range: this.rangeData(range),
          metric,
          items,
          peak: peak
            ? {
                fromDate: peak.fromDate,
                toDate: peak.toDate,
                valueYuan: formatYuan(peak.valueCents),
                transactionCount: peak.transactionCount,
              }
            : null,
        },
      },
      citations:
        result.hasData && peak
          ? [
              this.citation(
                context,
                `${range.label}${this.typeLabel(metric === 'INCOME' ? 'INCOME' : 'EXPENSE')}趋势`,
                'transactions',
                {
                  startAt: peak.drilldown.from,
                  endAt: peak.drilldown.to,
                  type: metric === 'NET' ? null : metric,
                  categoryId: null,
                  categoryRootId: null,
                  uncategorized: null,
                  accountId: null,
                  payerId: null,
                  keyword: null,
                },
              ),
            ]
          : [],
    };
  }

  private async getPeriodSummary(
    args: unknown,
    context: AiToolContext,
  ): Promise<ToolData> {
    const record = args as Record<string, unknown>;
    const { range, filters } = parseStatisticsArgs(
      args,
      { timezone: context.ledger.timezone, today: context.ledger.today },
      { extraKeys: ['granularity'] },
    );
    const granularity =
      record.granularity === 'MONTH' || record.granularity === 'YEAR'
        ? record.granularity
        : undefined;
    const resolved = await this.resolveFilters(filters, context);
    const result = (await this.statisticsService.periods(
      context.userId,
      context.ledger.id,
      {
        ...this.statisticsQuery(range, resolved, context.includeNotes),
        ...(granularity ? { granularity } : {}),
      },
    )) as StatisticsPeriods;
    const items = result.items.slice(0, this.config.toolMaxPoints).map((item) => ({
      fromDate: item.fromDate,
      toDate: item.toDate,
      expenseYuan: formatYuan(item.expenseCents),
      incomeYuan: formatYuan(item.incomeCents),
      netYuan: formatYuan(item.netCents),
      transactionCount: item.transactionCount,
    }));
    return {
      envelope: {
        ok: true,
        truncated: result.items.length > items.length,
        data: {
          hasData: result.summary.transactionCount > 0,
          range: this.rangeData(range),
          summary: {
            totalIncomeYuan: formatYuan(result.summary.totalIncomeCents),
            totalExpenseYuan: formatYuan(result.summary.totalExpenseCents),
            netYuan: formatYuan(result.summary.netCents),
            averageDailyExpenseYuan: formatYuan(
              result.summary.averageDailyExpenseCents,
            ),
            transactionCount: result.summary.transactionCount,
          },
          items,
        },
      },
      citations:
        result.summary.transactionCount > 0
          ? [
              this.citation(
                context,
                `${range.label}${this.typeLabel(resolved.type)}周期汇总`,
                'transactions',
                this.citationFilters(range, resolved),
              ),
            ]
          : [],
    };
  }

  private async searchTransactions(
    args: unknown,
    context: AiToolContext,
  ): Promise<ToolData> {
    const search = parseSearchArgs(args, {
      timezone: context.ledger.timezone,
      today: context.ledger.today,
    });
    const resolved = await this.resolveFilters(search, context);
    const result = await this.transactionService.list(context.userId, context.ledger.id, {
      page: 1,
      pageSize: Math.min(search.limit, this.config.toolSearchLimit),
      ...(resolved.type ? { type: resolved.type } : {}),
      ...(resolved.categoryId ? { categoryId: resolved.categoryId } : {}),
      ...(resolved.categoryRootId ? { categoryRootId: resolved.categoryRootId } : {}),
      ...(resolved.accountId ? { accountId: resolved.accountId } : {}),
      ...(resolved.payerId ? { payerId: resolved.payerId } : {}),
      ...(resolved.keyword ? { keyword: resolved.keyword } : {}),
      ...(search.range.startAt ? { from: search.range.startAt } : {}),
      ...(search.range.endAt ? { to: search.range.endAt } : {}),
      ...(search.minAmountCents == null ? {} : { minAmountCents: search.minAmountCents }),
      ...(search.maxAmountCents == null ? {} : { maxAmountCents: search.maxAmountCents }),
      searchNotes: context.includeNotes,
      excludeTransfers: true,
    });
    const items = result.items
      .filter((item) => item.type === 'EXPENSE' || item.type === 'INCOME')
      .map((item) => this.transactionSummary(item, context));
    return {
      envelope: {
        ok: true,
        truncated: result.total > items.length,
        data: {
          hasData: result.total > 0,
          range: this.rangeData(search.range),
          total: result.total,
          hasMore: result.total > items.length,
          notesIncluded: context.includeNotes,
          items,
        },
      },
      citations:
        result.total > 0
          ? [
              this.citation(
                context,
                `${search.range.label}账单明细`,
                'transactions',
                this.citationFilters(search.range, resolved),
              ),
            ]
          : [],
    };
  }

  private async getTransaction(
    args: unknown,
    context: AiToolContext,
  ): Promise<ToolData> {
    const ref = parseTransactionRef(args);
    const transactionId = context.refs.get(ref);
    if (!transactionId) {
      throw new AiToolArgumentError(
        'NOT_FOUND_FILTER',
        '该账单不在本次查询结果中，请重新检索',
      );
    }
    const detail = await this.transactionService.getDetail(
      context.userId,
      context.ledger.id,
      transactionId,
    );
    if (detail.type !== 'EXPENSE' && detail.type !== 'INCOME') {
      throw new AiToolArgumentError('NOT_FOUND_FILTER', '仅支持查询收支账单');
    }
    const summary = this.transactionSummary(detail, context);
    return {
      envelope: {
        ok: true,
        truncated: false,
        data: {
          ...summary,
          ref,
          transactionRef: ref,
        },
      },
      citations: [
        this.citation(
          context,
          `${summary.occurredAt}${this.typeLabel(detail.type)}账单`,
          'transaction',
          {
            startAt: null,
            endAt: null,
            type: detail.type,
            categoryId: null,
            categoryRootId: null,
            uncategorized: null,
            accountId: null,
            payerId: null,
            keyword: null,
          },
          transactionId,
        ),
      ],
    };
  }

  private async resolveNames(
    args: unknown,
    context: AiToolContext,
  ): Promise<ToolData> {
    const input = parseResolveNamesArgs(args);
    const candidates: Array<{ name: string; path?: string }> = [];
    if (input.kind === 'category') {
      const categories = await this.loadCategories(context);
      for (const category of categories) {
        if (input.type && category.type !== input.type) continue;
        const path = this.categoryPathFrom(category, categories);
        if (!input.query || this.matches(input.query, category.name, path)) {
          candidates.push({ name: category.name, path });
        }
      }
    } else if (input.kind === 'account') {
      const accounts = await this.loadAccounts(context);
      for (const account of accounts) {
        if (!input.query || this.matches(input.query, account.name)) {
          candidates.push({ name: account.name });
        }
      }
    } else {
      const members = await this.loadMembers(context);
      for (const member of members) {
        const name = this.memberName(member);
        if (!input.query || this.matches(input.query, name)) {
          candidates.push({ name });
        }
      }
    }
    return {
      envelope: {
        ok: true,
        truncated: candidates.length > 20,
        data: {
          kind: input.kind,
          candidates: candidates.slice(0, 20),
          count: candidates.length,
        },
      },
      citations: [],
    };
  }

  private transactionSummary(
    transaction: TransactionSummary,
    context: AiToolContext,
  ): Record<string, unknown> {
    const ref = `tx_${++context.nextRef}`;
    context.refs.set(ref, transaction.id);
    return {
      ref,
      occurredAt: formatLocalDate(transaction.occurredAt.toISOString(), context.ledger.timezone),
      type: transaction.type,
      amountYuan: formatYuan(transaction.amountCents),
      categoryName: transaction.category?.name ?? null,
      accountName: transaction.account?.name ?? null,
      payerName: transaction.payer?.nickname ?? null,
      title: transaction.title,
      ...(context.includeNotes
        ? { note: transaction.note ? transaction.note.slice(0, 200) : null }
        : {}),
    };
  }

  private statisticsQuery(
    range: ResolvedToolRange,
    filters: ResolvedFilters,
    includeNotes: boolean,
  ): StatisticsQuery {
    return {
      ...range.query,
      ...(filters.type ? { type: filters.type } : {}),
      ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
      ...(filters.categoryRootId ? { categoryRootId: filters.categoryRootId } : {}),
      ...(filters.accountId ? { accountId: filters.accountId } : {}),
      ...(filters.payerId ? { payerId: filters.payerId } : {}),
      ...(filters.keyword ? { keyword: filters.keyword } : {}),
      searchNotes: includeNotes,
    };
  }

  private async resolveFilters(
    args: ToolFilterArgs,
    context: AiToolContext,
  ): Promise<ResolvedFilters> {
    let type = args.type;
    let categoryId: string | undefined;
    let categoryRootId: string | undefined;
    if (args.categoryName) {
      const category = await this.resolveCategory(args.categoryName, type, context);
      if (type && category.type !== type) {
        throw new AiToolArgumentError('NOT_FOUND_FILTER', '分类不属于所选收支类型');
      }
      type = type ?? category.type;
      if (category.parentId === null) categoryRootId = category.id;
      else categoryId = category.id;
    }
    return {
      ...(type ? { type } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(categoryRootId ? { categoryRootId } : {}),
      ...(args.accountName
        ? { accountId: (await this.resolveAccount(args.accountName, context)).id }
        : {}),
      ...(args.payerName
        ? { payerId: (await this.resolvePayer(args.payerName, context)).userId }
        : {}),
      ...(args.keyword ? { keyword: args.keyword } : {}),
    };
  }

  private async resolveCategory(
    name: string,
    type: 'EXPENSE' | 'INCOME' | undefined,
    context: AiToolContext,
  ): Promise<CategorySummary> {
    const categories = await this.loadCategories(context);
    const matches = categories.filter((category) => {
      if (type && category.type !== type) return false;
      const path = this.categoryPathFrom(category, categories);
      return this.matches(name, category.name, path);
    });
    if (matches.length === 0) {
      throw new AiToolArgumentError('NOT_FOUND_FILTER', '没有找到匹配的分类');
    }
    if (matches.length > 1) {
      throw new AiToolArgumentError(
        'AMBIGUOUS_FILTER',
        '分类名称有多个匹配',
        matches.map((category) => this.categoryPathFrom(category, categories)).slice(0, 20),
      );
    }
    return matches[0];
  }

  private async resolveAccount(
    name: string,
    context: AiToolContext,
  ): Promise<AccountSummary> {
    const matches = (await this.loadAccounts(context)).filter((account) =>
      this.matches(name, account.name),
    );
    if (matches.length === 0) {
      throw new AiToolArgumentError('NOT_FOUND_FILTER', '没有找到匹配的账户');
    }
    if (matches.length > 1) {
      throw new AiToolArgumentError(
        'AMBIGUOUS_FILTER',
        '账户名称有多个匹配',
        matches.map((account) => account.name).slice(0, 20),
      );
    }
    return matches[0];
  }

  private async resolvePayer(
    name: string,
    context: AiToolContext,
  ): Promise<LedgerMemberSummary> {
    const members = await this.loadMembers(context);
    const current = members.find((member) => member.userId === context.userId);
    if (name.trim() === '我' && current) return current;
    const matches = members.filter((member) =>
      this.matches(name, this.memberName(member)),
    );
    if (matches.length === 0) {
      throw new AiToolArgumentError('NOT_FOUND_FILTER', '没有找到匹配的付款人');
    }
    if (matches.length > 1) {
      throw new AiToolArgumentError(
        'AMBIGUOUS_FILTER',
        '付款人名称有多个匹配',
        matches.map((member) => this.memberName(member)).slice(0, 20),
      );
    }
    return matches[0];
  }

  private async loadCategories(context: AiToolContext): Promise<CategorySummary[]> {
    if (context.categories) return context.categories;
    const items: CategorySummary[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const result = await this.categoryService.list(context.userId, context.ledger.id, {
        page,
        pageSize: 100,
      });
      items.push(...result.items);
      if (!result.hasNextPage) break;
    }
    context.categories = items;
    return items;
  }

  private async loadAccounts(context: AiToolContext): Promise<AccountSummary[]> {
    if (context.accounts) return context.accounts;
    const items: AccountSummary[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const result = await this.accountService.list(context.userId, context.ledger.id, {
        page,
        pageSize: 100,
      });
      items.push(...result.items);
      if (!result.hasNextPage) break;
    }
    context.accounts = items;
    return items;
  }

  private async loadMembers(context: AiToolContext): Promise<LedgerMemberSummary[]> {
    if (context.members) return context.members;
    const items: LedgerMemberSummary[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const result = await this.memberService.list(
        context.userId,
        context.ledger.id,
        page,
        100,
      );
      items.push(...result.items);
      if (!result.hasNextPage) break;
    }
    context.members = items;
    return items;
  }

  private categoryPath(categoryId: string | null, context: AiToolContext): string | null {
    if (!categoryId || !context.categories) return null;
    const category = context.categories.find((item) => item.id === categoryId);
    return category ? this.categoryPathFrom(category, context.categories) : null;
  }

  private categoryPathFrom(
    category: CategorySummary,
    categories: CategorySummary[],
  ): string {
    if (!category.parentId) return category.name;
    const parent = categories.find((item) => item.id === category.parentId);
    return parent ? `${parent.name}/${category.name}` : category.name;
  }

  private memberName(member: LedgerMemberSummary): string {
    return member.user.nickname?.trim() || '未设置昵称';
  }

  private matches(query: string, ...values: string[]): boolean {
    const normalized = this.normalizeName(query);
    return values.some((value) => this.normalizeName(value) === normalized);
  }

  private normalizeName(value: string): string {
    return value.trim().toLowerCase().replace(/>/g, '/').replace(/\s+/g, ' ');
  }

  private citation(
    context: AiToolContext,
    label: string,
    target: AiCitation['target'],
    filters: AiCitation['filters'],
    transactionId: string | null = null,
  ): AiCitation {
    return {
      id: `cite_${++context.citationSeq}`,
      label,
      ledgerId: context.ledger.id,
      target,
      filters,
      transactionId,
    };
  }

  private citationFilters(
    range: ResolvedToolRange,
    filters: ResolvedFilters,
  ): AiCitation['filters'] {
    return {
      startAt: range.startAt,
      endAt: range.endAt,
      type: filters.type ?? null,
      categoryId: filters.categoryId ?? null,
      categoryRootId: filters.categoryRootId ?? null,
      uncategorized: null,
      accountId: filters.accountId ?? null,
      payerId: filters.payerId ?? null,
      keyword: filters.keyword ?? null,
    };
  }

  private rangeData(range: ResolvedToolRange): Record<string, unknown> {
    return {
      fromDate: range.fromDate,
      toDate: range.toDate,
      timezone: range.timezone,
    };
  }

  private typeLabel(type: 'EXPENSE' | 'INCOME' | undefined): string {
    if (type === 'INCOME') return '收入';
    if (type === 'EXPENSE') return '支出';
    return '收支';
  }

  /** 超限时先裁剪明细，再退化为可恢复的 TRUNCATED 工具错误。 */
  private limitResult(envelope: AiToolEnvelope): AiToolEnvelope {
    if (Buffer.byteLength(JSON.stringify(envelope), 'utf8') <= this.config.toolMaxResultBytes) {
      return envelope;
    }
    if (envelope.ok && Array.isArray(envelope.data.items)) {
      envelope.data.items = envelope.data.items.slice(0, 10);
      envelope.truncated = true;
      if (Buffer.byteLength(JSON.stringify(envelope), 'utf8') <= this.config.toolMaxResultBytes) {
        return envelope;
      }
    }
    return {
      ok: false,
      error: {
        code: 'TRUNCATED',
        message: '查询结果过多，请缩小时间、分类或关键词范围',
      },
    };
  }

  private labelFor(name: AiToolName): string {
    const labels: Record<AiToolName, string> = {
      get_ledger_context: '正在读取账本信息…',
      get_statistics_overview: '正在查询收支统计…',
      get_category_breakdown: '正在查询分类统计…',
      get_trend: '正在查询收支趋势…',
      get_period_summary: '正在查询周期汇总…',
      search_transactions: '正在查找账单…',
      get_transaction: '正在读取账单详情…',
      resolve_ledger_names: '正在核对账本名称…',
    };
    return labels[name];
  }

  private doneLabelFor(name: AiToolName): string {
    const labels: Record<AiToolName, string> = {
      get_ledger_context: '已读取账本信息',
      get_statistics_overview: '已查询收支统计',
      get_category_breakdown: '已查询分类统计',
      get_trend: '已查询收支趋势',
      get_period_summary: '已查询周期汇总',
      search_transactions: '已查找账单',
      get_transaction: '已读取账单详情',
      resolve_ledger_names: '已核对账本名称',
    };
    return labels[name];
  }
}
