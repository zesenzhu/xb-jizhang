import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  ResolvedStatisticsGranularity,
  StatisticsQuery,
} from './statistics.types';

export interface StatisticsOccurredAtFilter {
  gte?: Date;
  lt?: Date;
}

interface NormalizedStatisticsFilters {
  type?: StatisticsQuery['type'];
  categoryId?: string;
  categoryRootId?: string;
  uncategorized?: boolean;
  accountId?: string;
  payerId?: string;
  createdById?: string;
  keyword?: string;
  searchNotes?: boolean;
}

function normalizeFilters(query: StatisticsQuery): NormalizedStatisticsFilters {
  if (
    (query.categoryId !== undefined && query.categoryRootId !== undefined) ||
    (query.uncategorized === true &&
      (query.categoryId !== undefined || query.categoryRootId !== undefined))
  ) {
    throw new BadRequestException({
      code: 40021,
      message: '统计参数不合法',
      data: null,
    });
  }
  const keyword = query.keyword?.trim();
  return {
    ...(query.type === undefined ? {} : { type: query.type }),
    ...(query.categoryId === undefined ? {} : { categoryId: query.categoryId }),
    ...(query.categoryRootId === undefined
      ? {}
      : { categoryRootId: query.categoryRootId }),
    ...(query.uncategorized === undefined ? {} : { uncategorized: query.uncategorized }),
    ...(query.accountId === undefined ? {} : { accountId: query.accountId }),
    ...(query.payerId === undefined ? {} : { payerId: query.payerId }),
    ...(query.createdById === undefined ? {} : { createdById: query.createdById }),
    ...(keyword ? { keyword } : {}),
    ...(query.searchNotes === false ? { searchNotes: false } : {}),
  };
}

function visibilityCondition(
  userId: string,
  ledgerId: string,
): Prisma.TransactionWhereInput {
  return {
    OR: [
      { accountId: null },
      {
        account: {
          ledgerId,
          OR: [
            { visibility: 'SHARED' },
            { visibility: 'PRIVATE', ownerId: userId },
          ],
        },
      },
    ],
  };
}

export function buildStatisticsWhere(
  userId: string,
  ledgerId: string,
  query: StatisticsQuery,
  occurredAt?: StatisticsOccurredAtFilter,
): Prisma.TransactionWhereInput {
  const filters = normalizeFilters(query);
  const and: Prisma.TransactionWhereInput[] = [
    visibilityCondition(userId, ledgerId),
  ];
  if (filters.payerId !== undefined) {
    and.push({
      payer: {
        is: { ledgerMemberships: { some: { ledgerId, status: 'ACTIVE' } } },
      },
    });
  }
  if (filters.keyword !== undefined) {
    const keywordConditions: Prisma.TransactionWhereInput[] = [
      { title: { contains: filters.keyword, mode: 'insensitive' } },
    ];
    if (filters.searchNotes !== false) {
      keywordConditions.push({
        note: { contains: filters.keyword, mode: 'insensitive' },
      });
    }
    and.push({ OR: keywordConditions });
  }

  return {
    ledgerId,
    deletedAt: null,
    type: filters.type ?? { in: ['EXPENSE', 'INCOME'] },
    ...(filters.uncategorized === true
      ? { categoryId: null }
      : filters.categoryId === undefined
        ? {}
        : { categoryId: filters.categoryId, category: { ledgerId } }),
    ...(filters.uncategorized === true || filters.categoryRootId === undefined
      ? {}
      : {
          OR: [
            {
              categoryId: filters.categoryRootId,
              category: { ledgerId, parentId: null },
            },
            {
              category: {
                ledgerId,
                parentId: filters.categoryRootId,
                parent: { ledgerId, parentId: null },
              },
            },
          ],
        }),
    ...(filters.accountId === undefined
      ? {}
      : { accountId: filters.accountId }),
    ...(filters.payerId === undefined ? {} : { payerId: filters.payerId }),
    ...(filters.createdById === undefined ? {} : { createdById: filters.createdById }),
    ...(occurredAt === undefined ? {} : { occurredAt }),
    AND: and,
  };
}

function buildStatisticsSqlConditions(
  userId: string,
  ledgerId: string,
  query: StatisticsQuery,
  occurredAt: StatisticsOccurredAtFilter | undefined,
): Prisma.Sql[] {
  const filters = normalizeFilters(query);
  const conditions: Prisma.Sql[] = [
    Prisma.sql`t."ledger_id" = ${ledgerId}`,
    Prisma.sql`t."deleted_at" IS NULL`,
    Prisma.sql`t."type" IN ('EXPENSE', 'INCOME')`,
    Prisma.sql`(
      t."account_id" IS NULL OR (
        a."ledger_id" = ${ledgerId} AND (
          a."visibility" = 'SHARED' OR
          (a."visibility" = 'PRIVATE' AND a."owner_id" = ${userId})
        )
      )
    )`,
  ];

  if (filters.type !== undefined) {
    conditions.push(Prisma.sql`t."type" = ${filters.type}::"TransactionType"`);
  }
  if (filters.categoryId !== undefined) {
    conditions.push(
      Prisma.sql`c."id" = ${filters.categoryId} AND c."ledger_id" = ${ledgerId}`,
    );
  }
  if (filters.uncategorized === true) {
    conditions.push(Prisma.sql`t."category_id" IS NULL`);
  }
  if (filters.categoryRootId !== undefined) {
    conditions.push(Prisma.sql`(
      (t."category_id" = ${filters.categoryRootId} AND c."ledger_id" = ${ledgerId} AND c."parent_id" IS NULL) OR
      (c."parent_id" = ${filters.categoryRootId} AND c."ledger_id" = ${ledgerId} AND p."ledger_id" = ${ledgerId} AND p."parent_id" IS NULL)
    )`);
  }
  if (filters.accountId !== undefined) {
    conditions.push(Prisma.sql`t."account_id" = ${filters.accountId}`);
  }
  if (filters.payerId !== undefined) {
    conditions.push(Prisma.sql`t."payer_id" = ${filters.payerId} AND EXISTS (
      SELECT 1 FROM "ledger_member" AS l
      WHERE l."ledger_id" = ${ledgerId}
        AND l."user_id" = ${filters.payerId}
        AND l."status" = 'ACTIVE'
    )`);
  }
  if (filters.createdById !== undefined) {
    conditions.push(Prisma.sql`t."created_by_id" = ${filters.createdById}`);
  }
  if (filters.keyword !== undefined) {
    conditions.push(Prisma.sql`(
      POSITION(LOWER(${filters.keyword}) IN LOWER(COALESCE(t."title", ''))) > 0 OR
      POSITION(LOWER(${filters.keyword}) IN LOWER(COALESCE(t."note", ''))) > 0
    )`);
  }
  if (occurredAt?.gte !== undefined) {
    conditions.push(Prisma.sql`t."occurred_at" >= ${occurredAt.gte}`);
  }
  if (occurredAt?.lt !== undefined) {
    conditions.push(Prisma.sql`t."occurred_at" < ${occurredAt.lt}`);
  }

  return conditions;
}

function statisticsFromJoins(): Prisma.Sql {
  return Prisma.sql`
    FROM "transaction" AS t
    LEFT JOIN "account" AS a ON a."id" = t."account_id"
    LEFT JOIN "category" AS c ON c."id" = t."category_id"
    LEFT JOIN "category" AS p ON p."id" = c."parent_id"
  `;
}

export function buildStatisticsDayCountQuery(
  userId: string,
  ledgerId: string,
  query: StatisticsQuery,
  occurredAt: StatisticsOccurredAtFilter | undefined,
  timezone: string,
): Prisma.Sql {
  const conditions = buildStatisticsSqlConditions(
    userId,
    ledgerId,
    query,
    occurredAt,
  );
  return Prisma.sql`
    SELECT COUNT(DISTINCT (t."occurred_at" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone})::date)::int AS "count"
    ${statisticsFromJoins()}
    WHERE ${Prisma.join(conditions, ' AND ')}
  `;
}

export function buildStatisticsPeriodAggregateQuery(
  userId: string,
  ledgerId: string,
  query: StatisticsQuery,
  occurredAt: StatisticsOccurredAtFilter,
  timezone: string,
  granularity: ResolvedStatisticsGranularity,
): Prisma.Sql {
  const conditions = buildStatisticsSqlConditions(
    userId,
    ledgerId,
    query,
    occurredAt,
  );
  const localOccurredAt = Prisma.sql`(
    t."occurred_at" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}
  )`;
  const bucket = Prisma.sql`DATE_TRUNC(${granularity.toLowerCase()}, ${localOccurredAt})`;

  // PostgreSQL 要求分组表达式完全匹配；先在 CTE 中计算一次参数化分桶值。
  return Prisma.sql`
    WITH bucketed AS (
      SELECT
        ${bucket} AS "bucket",
        t."id" AS "transactionId",
        t."type" AS "transactionType",
        t."amount_cents" AS "amountCents"
      ${statisticsFromJoins()}
      WHERE ${Prisma.join(conditions, ' AND ')}
    )
    SELECT
      TO_CHAR("bucket", 'YYYY-MM-DD') AS "periodStart",
      COALESCE(SUM("amountCents") FILTER (WHERE "transactionType" = 'EXPENSE'), 0)::text AS "expenseCents",
      COALESCE(SUM("amountCents") FILTER (WHERE "transactionType" = 'INCOME'), 0)::text AS "incomeCents",
      COUNT("transactionId")::int AS "transactionCount"
    FROM bucketed
    GROUP BY "bucket"
    ORDER BY "bucket"
  `;
}
