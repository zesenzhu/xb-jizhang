import type { AiChatRole, AiMessageStatus } from '@/lib/api/ai-types';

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
}
