import type {
  AiChatRole,
  AiCitation,
  AiMessageStatus,
} from '@/lib/api/ai-types';

/** 当前设备上某个用户的生效配置；apiKey 只在这里持久化，不进入 Zustand。 */
/**
 * 当前设备上某个用户的生效配置。
 * apiKey 只在这里持久化，不能进入 Zustand、URL 或日志。
 */
export interface AiSettingsRecord {
  userId: string;
  /** 服务端归一化后的 Base URL（保存时以接口返回为准）。 */
  baseUrl: string;
  model: string;
  apiKey: string;
  enabled: boolean;
  lastTestedAt: string | null;
  savedAt: string;
  /** 第八期：是否允许 AI 读取当前绑定账本；默认关闭。 */
  dataAccessEnabled?: boolean;
  /** 第八期：是否允许备注进入检索和回答；仅数据模式生效。 */
  includeNotes?: boolean;
}

/** 按用户和说明版本保存的隐私同意记录；退出登录不删除。 */
/**
 * 按用户和说明版本保存的隐私同意记录。
 * 退出登录不删除；切换账号时只读取当前账号自己的记录。
 */
export interface AiConsentRecord {
  userId: string;
  version: string;
  agreedAt: string;
  /** 第八期账本数据说明的版本与同意时间；与第七期通用同意共存。 */
  ledgerVersion?: string;
  ledgerAgreedAt?: string;
}

/**
 * 本地会话元数据。与会话消息分仓，流式追加时不必重写整条会话。
 */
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
  /** 第八期：会话绑定的账本；null/缺省表示第七期通用对话。 */
  ledgerId?: string | null;
  ledgerName?: string | null;
  ledgerRole?: 'OWNER' | 'EDITOR' | 'VIEWER' | null;
}

/**
 * 本地会话消息。
 * seq 用于稳定排序；status 记录完成、停止、中断或失败，重新打开时据此恢复展示。
 */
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
  /** 失败原因随消息持久化，重试/刷新后仍能在气泡里看到，而不是只存在于页面状态。 */
  errorTitle?: string | null;
  errorMessage?: string | null;
  errorKind?: string | null;
  /** 第八期：服务端生成的数据引用与数据截止时间。 */
  citations?: AiCitation[] | null;
  /** 只保存用户可读的工具进度摘要，不保存参数、SQL 或内部 ID。 */
  toolSummary?: string[] | null;
  dataAsOf?: string | null;
}

/** 导航和助手页共享的轻量摘要，刻意不包含 apiKey。 */
/**
 * 导航和助手页共享的轻量摘要。
 * 刻意不包含 apiKey，避免敏感值扩散到 React 状态。
 */
export interface AiSummary {
  enabled: boolean;
  hasConfig: boolean;
  model: string | null;
  consentAgreed: boolean;
  /** 第八期：账本数据开关、备注开关和专用同意状态。 */
  dataAccessEnabled: boolean;
  includeNotes: boolean;
  ledgerConsentAgreed: boolean;
}
