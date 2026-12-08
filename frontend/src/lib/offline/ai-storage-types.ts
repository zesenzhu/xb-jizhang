import type { AiChatRole, AiMessageStatus } from '@/lib/api/ai-types';

/** 当前设备上某个用户的生效配置；apiKey 只在这里持久化，不进入 Zustand。 */
export interface AiSettingsRecord {
  userId: string;
  /** 服务端归一化后的 Base URL（保存时以接口返回为准）。 */
  baseUrl: string;
  model: string;
  apiKey: string;
  enabled: boolean;
  lastTestedAt: string | null;
  savedAt: string;
}

/** 按用户和说明版本保存的隐私同意记录；退出登录不删除。 */
export interface AiConsentRecord {
  userId: string;
  version: string;
  agreedAt: string;
}

export interface AiSessionRecord {
  /** `${userId}:${sessionId}` */
  key: string;
  userId: string;
  sessionId: string;
  title: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface AiMessageRecord {
  /** `${userId}:${sessionId}:${messageId}` */
  key: string;
  userId: string;
  sessionId: string;
  messageId: string;
  /** 会话内递增序号，用于稳定排序。 */
  seq: number;
  role: AiChatRole;
  content: string;
  status: AiMessageStatus;
  model: string | null;
  createdAt: string;
}

/** 导航和助手页共享的轻量摘要，刻意不包含 apiKey。 */
export interface AiSummary {
  enabled: boolean;
  hasConfig: boolean;
  model: string | null;
  consentAgreed: boolean;
}
