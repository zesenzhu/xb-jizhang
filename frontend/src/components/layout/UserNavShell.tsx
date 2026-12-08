'use client';

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { MobileBottomNav, type NavTab } from '@/components/mobile/MobileBottomNav';
import { DesktopPrimaryNav } from '@/components/layout/DesktopPrimaryNav';
import { getUserPrimaryTab, isUserPrimaryTabRoute } from '@/lib/routing/routes';
import { useAiStore } from '@/store/aiStore';

export interface UserNavShellProps {
  children: React.ReactNode;
}

/**
 * 用户端全局导航外壳。
 *
 * 底栏常驻在布局层，一级页面互相切换时保持挂载，避免 DOM 反复卸载导致跳闪；
 * 二级页面（我的账本、账本设置、成员管理等）自动隐藏底栏，靠页面内返回。
 * AI 助手开启且配置有效时，移动端底栏与桌面顶部条同时变为四项。
 */
export function UserNavShell({ children }: UserNavShellProps): React.JSX.Element {
  const pathname = usePathname();
  const assistantEnabled = useAiStore((state) => state.enabled);

  const currentTab = pathname ? getUserPrimaryTab(pathname) : null;
  const isPrimaryTab = pathname ? isUserPrimaryTabRoute(pathname) : false;
  // 助手页自己按「视口 - 底栏」计算高度，外壳不再叠加底部留白，避免输入框上方出现空档。
  // 助手页自行按“视口 - 底栏”计算高度，外壳不再叠加底部留白。
  const isAssistantPage = currentTab === 'assistant';

  return (
    <div className="relative min-h-screen bg-app-bg text-text-main">
      {/* 仅一级页留出底栏避让高度；桌面端没有底栏，少量留白即可。 */}
      <div className={isPrimaryTab && !isAssistantPage ? 'pb-24 sm:pb-4' : ''}>
        {isPrimaryTab && currentTab && (
          <DesktopPrimaryNav
            activeTab={currentTab}
            assistantEnabled={assistantEnabled}
          />
        )}
        {children}
      </div>

      {isPrimaryTab && currentTab && (
        <MobileBottomNav
          activeTab={currentTab as NavTab}
          assistantEnabled={assistantEnabled}
        />
      )}
    </div>
  );
}
