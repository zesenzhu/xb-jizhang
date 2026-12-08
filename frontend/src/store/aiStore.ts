/**
 * AI 启用摘要的运行时状态。
 *
 * 只保存导航和助手页需要的轻量摘要；API Key 始终留在 IndexedDB，
 * 由 lib/api/ai-api.ts 在发请求时读取，不进入 Zustand 或 React 状态。
 */

import { create } from 'zustand';
import type { AiSummary } from '@/lib/offline/ai-storage-types';

/**
 * 摘要加载状态。unknown 时导航不提前增减入口，避免刷新时闪动。
 */
export type AiStoreStatus = 'unknown' | 'ready';

/**
 * AI 启用摘要与更新动作。
 * 只保存导航和助手页需要的字段，不保存完整配置或 API Key。
 */
export interface AiStoreState extends AiSummary {
  status: AiStoreStatus;
  setSummary: (summary: AiSummary) => void;
  clear: () => void;
}

const emptySummary: AiSummary = {
  enabled: false,
  hasConfig: false,
  model: null,
  consentAgreed: false,
  dataAccessEnabled: false,
  includeNotes: false,
  ledgerConsentAgreed: false,
};

/**
 * 全局 AI 摘要 store。
 * setSummary 在登录/读取配置后调用；clear 在退出登录、切换账号或读取失败时调用。
 */
export const useAiStore = create<AiStoreState>((set) => ({
  ...emptySummary,
  status: 'unknown',
  setSummary: (summary) => set({ ...summary, status: 'ready' }),
  // 退出登录或切换账号后立即隐藏「助手」，不用等待下一次读取。
  clear: () => set({ ...emptySummary, status: 'ready' }),
}));
