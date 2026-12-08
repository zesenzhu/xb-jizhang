/**
 * AI 启用摘要的初始化与跨标签页同步。
 *
 * 在 UserWorkspaceProvider 中调用：登录后读取本机摘要，退出登录或切换账号时清空；
 * 其他标签页修改配置、开关或同意状态后重新读取，保证导航即时更新。
 */

'use client';

import * as React from 'react';
import { AI_CONSENT_VERSION, AI_LEDGER_CONSENT_VERSION } from '@/lib/ai/consent';
import { subscribeAiChanged } from '@/lib/ai/ai-sync';
import { loadAiSummary } from '@/lib/offline/ai-storage';
import { useAiStore } from '@/store/aiStore';
import { useUserAuthStore } from '@/store/userAuthStore';

/**
 * 在用户工作区挂载 AI 摘要的初始化与同步。
 * 登录后读取本机摘要；跨标签页配置/同意变化时重读；退出登录立即清空。
 * 读取失败时保持入口隐藏，不能因为本地存储异常阻塞其他页面。
 */
export function useAiBootstrap(): void {
  const userId = useUserAuthStore((state) => state.currentUser?.id ?? null);
  const authStatus = useUserAuthStore((state) => state.status);
  const setSummary = useAiStore((state) => state.setSummary);
  const clear = useAiStore((state) => state.clear);

  React.useEffect(() => {
    if (authStatus !== 'authenticated' || !userId) {
      clear();
      return;
    }

    let cancelled = false;
    const reload = (): void => {
      void loadAiSummary(userId, AI_CONSENT_VERSION, AI_LEDGER_CONSENT_VERSION)
        .then((summary) => {
          if (!cancelled) setSummary(summary);
        })
        .catch(() => {
          // 浏览器不支持 IndexedDB 或迁移失败时保持隐藏入口，不影响其他页面。
          if (!cancelled) clear();
        });
    };

    reload();
    const unsubscribe = subscribeAiChanged(userId, reload);
    // BroadcastChannel 不可用或消息丢失时的兜底。
    const onFocus = (): void => reload();
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('focus', onFocus);
    };
  }, [authStatus, userId, setSummary, clear]);
}
