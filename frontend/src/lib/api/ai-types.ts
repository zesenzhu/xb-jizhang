/**
 * 第七期 AI 助手的前端类型。
 *
 * 契约来源：docs/api/AI助手接口.md（0.1，设计评审中）。
 * 页面与组件只使用这里的类型；字段差异收敛在 lib/api/ai-api.ts。
 */

export type AiChatRole = 'user' | 'assistant';

export interface AiModelListResponse {
  /** 服务端归一化后的 Base URL，前端保存并用于地址预览。 */
  baseUrl: string;
  /** 去空并按首次出现顺序去重后的模型 id。 */
  models: string[];
}

export type AiTestCheckedBy = 'models' | 'chat';

export interface AiTestResponse {
  ok: boolean;
  baseUrl: string;
  model: string;
  checkedBy: AiTestCheckedBy;
}

export interface AiChatMessageInput {
  role: AiChatRole;
  content: string;
}

export interface AiModelsRequest {
  baseUrl: string;
  apiKey: string;
}

export interface AiTestRequest extends AiModelsRequest {
  model: string;
}

export interface AiChatRequest extends AiModelsRequest {
  model: string;
  messages: AiChatMessageInput[];
}

export type AiChatErrorReason = 'context_length' | 'content_filter' | 'invalid_request';

/** 后端归一化后的 SSE 事件；`: ping` 心跳由解析器丢弃。 */
export type AiChatStreamEvent =
  | { type: 'meta'; model: string }
  | { type: 'delta'; content: string }
  | { type: 'done'; finishReason: string | null }
  | {
      type: 'error';
      code: number;
      message: string;
      retryAfterSeconds: number | null;
      reason: string | null;
    };

/** 本地会话消息状态，用于区分完成、停止与中断。 */
export type AiMessageStatus = 'complete' | 'streaming' | 'stopped' | 'interrupted' | 'failed';
