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
export type AiRateLimitBucket = 'models' | 'test' | 'chat';

/** 测试连接的实际验证方式：模型列表命中或最小对话探测。 */
export type AiCheckedBy = 'models' | 'chat';
