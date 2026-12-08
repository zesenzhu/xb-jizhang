/**
 * 第七期 AI 助手的前端类型。
 *
 * 契约来源：docs/api/AI助手接口.md（0.1，设计评审中）。
 * 页面与组件只使用这里的类型；字段差异收敛在 lib/api/ai-api.ts。
 */

/**
 * 对话消息角色。
 * 本期只允许 user / assistant；固定系统提示词由后端注入，前端不能发送 system。
 */
export type AiChatRole = 'user' | 'assistant';

/**
 * 模型列表响应。
 * baseUrl 是服务端归一化后的地址，保存配置时以它为准；models 已去空并按首次出现顺序去重。
 */
export interface AiModelListResponse {
  /** 服务端归一化后的 Base URL，前端保存并用于地址预览。 */
  baseUrl: string;
  /** 去空并按首次出现顺序去重后的模型 id。 */
  models: string[];
}

/**
 * 测试连接的校验方式：
 * models 表示模型列表已包含所选模型；chat 表示列表不可用，改用最小对话请求验证。
 */
export type AiTestCheckedBy = 'models' | 'chat';

/**
 * 测试连接响应。测试成功只代表本次可用，不修改服务端状态。
 */
export interface AiTestResponse {
  ok: boolean;
  baseUrl: string;
  model: string;
  checkedBy: AiTestCheckedBy;
}

/** 数据模式下服务端回显的账本上下文；不含账本 ID。 */
export interface AiLedgerContext {
  name: string;
  currency: string;
  timezone: string;
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
  readonly: boolean;
}

/** 服务端生成的引用；前端只负责展示和按 filters 跳转，不能自行拼接。 */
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

/** 工具进度事件；label 是服务端生成的用户可读文案。 */
export interface AiToolProgressEvent {
  phase: 'start' | 'done' | 'error';
  label: string;
}

/**
 * 发送给后端的单条对话消息。
 * content 由前端先做输入上限校验，后端仍会做 8000/16000 字符的硬校验。
 */
export interface AiChatMessageInput {
  role: AiChatRole;
  content: string;
}

/**
 * 获取模型列表的请求体。Key 只放请求体，不能进入 URL 或日志。
 */
export interface AiModelsRequest {
  baseUrl: string;
  apiKey: string;
}

/**
 * 测试连接请求体，在地址和 Key 之外指定要验证的模型。
 */
export interface AiTestRequest extends AiModelsRequest {
  model: string;
}

/**
 * 流式对话请求体。
 * messages 最后一条必须是 user，且不包含 system；上下文裁剪由前端负责。
 */
export interface AiChatRequest extends AiModelsRequest {
  model: string;
  messages: AiChatMessageInput[];
  /** 仅账本数据模式发送；通用对话不携带这三个字段。 */
  dataAccess?: boolean;
  ledgerId?: string;
  includeNotes?: boolean;
}

/**
 * 上游错误归类，用于区分上下文过长、内容过滤和其他无效请求。
 */
export type AiChatErrorReason = 'context_length' | 'content_filter' | 'invalid_request';

/** 后端归一化后的 SSE 事件；`: ping` 心跳由解析器丢弃。 */
/**
 * 后端归一化后的 SSE 事件。
 * 页面只消费这四种事件，不接触 OpenAI 原始分片；流开始后的错误也走 error 事件。
 */
export type AiChatStreamEvent =
  | {
      type: 'meta';
      model: string;
      dataMode?: boolean;
      ledger?: AiLedgerContext;
    }
  | { type: 'tool'; phase: AiToolProgressEvent['phase']; label: string }
  | { type: 'delta'; content: string }
  | {
      type: 'done';
      finishReason: string | null;
      citations?: AiCitation[];
      dataAsOf?: string;
    }
  | {
      type: 'error';
      code: number;
      message: string;
      retryAfterSeconds: number | null;
      reason: string | null;
    };

/** 本地会话消息状态，用于区分完成、停止与中断。 */
/**
 * 本地消息状态。streaming 只存在于生成过程中，重新打开页面时按 interrupted 展示。
 */
export type AiMessageStatus = 'complete' | 'streaming' | 'stopped' | 'interrupted' | 'failed';
