import type { AiToolName } from './ai-tool.types';

/** OpenAI tools 协议中的函数定义；工具名和 schema 只能由服务端维护。 */
export interface AiToolDefinition {
  type: 'function';
  function: {
    name: AiToolName;
    description: string;
    parameters: Record<string, unknown>;
  };
}

const rangeProperties = {
  range: {
    type: 'string',
    enum: [
      'current_week',
      'last_week',
      'current_month',
      'last_month',
      'current_year',
      'last_year',
      'last_30_days',
      'all',
      'custom',
    ],
    description: '语义时间范围；自然周期由服务端按账本时区解析。',
  },
  fromDate: {
    type: 'string',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    description: '仅 range=custom 时使用，YYYY-MM-DD。',
  },
  toDate: {
    type: 'string',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    description: '仅 range=custom 时使用，YYYY-MM-DD。',
  },
} as const;

const nameFilterProperties = {
  categoryName: {
    type: 'string',
    maxLength: 80,
    description: '分类名称或“一级/二级”路径，例如“餐饮”或“餐饮/外卖”。',
  },
  accountName: {
    type: 'string',
    maxLength: 80,
    description: '账户名称，必须是当前账本中当前用户可见的账户。',
  },
  payerName: {
    type: 'string',
    maxLength: 80,
    description: '付款人昵称，例如“我”或成员昵称。',
  },
} as const;

const typeProperty = {
  type: 'string',
  enum: ['EXPENSE', 'INCOME'],
  description: '收支类型；支出为 EXPENSE，收入为 INCOME。',
} as const;

const keywordProperty = {
  type: 'string',
  maxLength: 100,
  description: '标题关键词；备注是否参与匹配由用户设置决定。',
} as const;

/**
 * 固定工具清单。
 *
 * 工具参数不包含账本 ID、用户 ID 或内部资源 ID；新增工具必须同时更新白名单、
 * 参数校验、结果裁剪和权限测试。
 */
export const AI_TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'get_ledger_context',
      description: '读取当前账本的名称、币种、时区、角色、今天和本月范围；不含账本 ID。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_statistics_overview',
      description: '查询当前账本在指定范围内的收入、支出、结余、日均和笔数。',
      parameters: {
        type: 'object',
        properties: {
          ...rangeProperties,
          type: typeProperty,
          ...nameFilterProperties,
          keyword: keywordProperty,
        },
        required: ['range'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_category_breakdown',
      description: '查询指定收支类型在范围内的分类金额、占比、笔数和可选对比。',
      parameters: {
        type: 'object',
        properties: {
          ...rangeProperties,
          type: typeProperty,
          categoryLevel: { type: 'string', enum: ['ROOT', 'CHILD'] },
          sortBy: { type: 'string', enum: ['AMOUNT', 'PERCENTAGE'] },
          ...nameFilterProperties,
          keyword: keywordProperty,
        },
        required: ['range', 'type'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_trend',
      description: '查询指定范围内的收支趋势和峰值；返回点数受服务端上限限制。',
      parameters: {
        type: 'object',
        properties: {
          ...rangeProperties,
          metric: { type: 'string', enum: ['EXPENSE', 'INCOME', 'NET'] },
          granularity: { type: 'string', enum: ['DAY', 'MONTH', 'YEAR'] },
          ...nameFilterProperties,
          keyword: keywordProperty,
        },
        required: ['range'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_period_summary',
      description: '查询指定范围内的周/月/年周期汇总，返回汇总和各周期收支。',
      parameters: {
        type: 'object',
        properties: {
          ...rangeProperties,
          granularity: { type: 'string', enum: ['MONTH', 'YEAR'] },
          ...nameFilterProperties,
          keyword: keywordProperty,
        },
        required: ['range'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_transactions',
      description: '按范围、类型、名称、关键词和金额区间检索账单摘要，最多返回 20 条和 opaque ref。',
      parameters: {
        type: 'object',
        properties: {
          ...rangeProperties,
          type: typeProperty,
          ...nameFilterProperties,
          keyword: keywordProperty,
          minAmountYuan: { type: 'string', pattern: '^\\d+(\\.\\d{1,2})?$' },
          maxAmountYuan: { type: 'string', pattern: '^\\d+(\\.\\d{1,2})?$' },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
        },
        required: ['range'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_transaction',
      description: '使用 search_transactions 返回的 transactionRef 读取单笔账单摘要。',
      parameters: {
        type: 'object',
        properties: {
          transactionRef: { type: 'string', maxLength: 64 },
        },
        required: ['transactionRef'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resolve_ledger_names',
      description: '在分类、账户或付款人名称有歧义时，查询当前账本内的候选名称和路径。',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['category', 'account', 'member'] },
          query: { type: 'string', maxLength: 80 },
          type: typeProperty,
        },
        required: ['kind'],
        additionalProperties: false,
      },
    },
  },
];

/** 工具名白名单，用于拒绝模型编造的工具。 */
export const AI_TOOL_NAMES = new Set<AiToolName>(
  AI_TOOL_DEFINITIONS.map((definition) => definition.function.name),
);
