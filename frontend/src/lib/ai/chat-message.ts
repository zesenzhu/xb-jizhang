import type {
  AiChatRole,
  AiCitation,
  AiMessageStatus,
  AiToolProgressEvent,
} from '@/lib/api/ai-types';

/** 对话页渲染用的消息结构；与 IndexedDB 记录相比只保留界面需要的字段。 */
export interface ChatMessage {
  id: string;
  role: AiChatRole;
  content: string;
  status: AiMessageStatus;
  model: string | null;
  createdAt: string;
  /** 失败原因随消息展示和持久化；成功/停止/中断时为 null。 */
  error: { title: string; message: string; kind: string } | null;
  /** 第八期：服务端引用、工具摘要、数据截止时间；通用对话为 null。 */
  citations: AiCitation[] | null;
  toolSummary: string[] | null;
  dataAsOf: string | null;
  /** 当前生成的工具进度，仅内存展示，不持久化。 */
  toolProgress: AiToolProgressEvent[] | null;
}
