/** AI 转发模块的公共类型；外部输入先按 DTO 校验，再在这里收窄。 */

/** 模型列表和测试连接共用的输入；Key 只来自当前请求，不落库。 */
export interface AiCredentialsInput {
  baseUrl: string;
  apiKey: string;
}

/** 测试连接输入：在凭证之外再指定要验证的模型。 */
export interface AiModelInput extends AiCredentialsInput {
  model: string;
}

/** 对话角色；system 由后端固定注入，客户端只能提交 user/assistant。 */
export type AiChatRole = 'user' | 'assistant';

/** 单条对话消息；content 长度上限由 DTO 和 Service 双重校验。 */
export interface AiChatMessageInput {
  role: AiChatRole;
  content: string;
}

/** 流式对话输入；messages 最后一条必须是 user。 */
export interface AiChatInput extends AiModelInput {
  messages: AiChatMessageInput[];
  /** 第八期：是否启用账本只读工具；缺省为通用对话。 */
  dataAccess?: boolean;
  /** 第八期：数据模式绑定的账本，仅服务端用于权限校验，不进入模型上下文。 */
  ledgerId?: string;
  /** 第八期：是否允许备注进入工具结果和关键词检索。 */
  includeNotes?: boolean;
}

/** 数据模式加载后的账本上下文；id 不进入模型上下文。 */
export interface AiLedgerContext {
  id: string;
  name: string;
  currency: string;
  timezone: string;
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
  today: string;
  currentMonth: { fromDate: string; toDate: string };
}

/** 前端可跳转的数据引用；由服务端工具结果生成，模型不可修改。 */
export interface AiCitation {
  id: string;
  label: string;
  ledgerId: string;
  target: 'transactions' | 'transaction';
  filters: {
    startAt: string | null;
    endAt: string | null;
    type: 'EXPENSE' | 'INCOME' | null;
    categoryId: string | null;
    categoryRootId: string | null;
    uncategorized: boolean | null;
    accountId: string | null;
    payerId: string | null;
    keyword: string | null;
  };
  transactionId: string | null;
}

/** DNS 解析得到的单个地址；family 只允许 IPv4/IPv6。 */
export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/** 已经通过协议、主机和 DNS 校验，连接时必须使用的目标。 */
export interface AiResolvedTarget {
  /** 归一化后的 Base URL，例如 https://api.example.com/v1。 */
  baseUrl: string;
  protocol: 'http:' | 'https:';
  /** 连接和 TLS 校验使用的主机名（IPv6 不含方括号）。 */
  hostname: string;
  port: number;
  /** 归一化后的路径前缀，不含末尾斜杠，例如 /v1。 */
  pathPrefix: string;
  /** 已校验的地址；连接时不得重新解析。 */
  addresses: ResolvedAddress[];
}

/** 限流桶；三者独立计数，避免测试连接挤占对话额度。 */
export type AiRateLimitBucket = 'models' | 'test' | 'chat' | 'tools';

/** 测试连接的实际验证方式：模型列表命中或最小对话探测。 */
export type AiCheckedBy = 'models' | 'chat';
