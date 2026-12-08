'use client';

import * as React from 'react';
import Link from 'next/link';
import { BarChart3, NotebookTabs, Sparkles, User } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  getVisiblePrimaryTabs,
  type UserPrimaryTab,
} from '@/lib/routing/routes';

const ICONS: Record<UserPrimaryTab, typeof NotebookTabs> = {
  ledger: NotebookTabs,
  statistics: BarChart3,
  assistant: Sparkles,
  profile: User,
};

/**
 * 桌面顶部导航属性。
 * activeTab 由当前路由推导；assistantEnabled 决定是否出现第四项。
 */
export interface DesktopPrimaryNavProps {
  activeTab: UserPrimaryTab;
  assistantEnabled?: boolean;
  className?: string;
}

/**
 * 桌面端主导航。
 *
 * 现有用户端在宽屏下是 `max-w-md` 单列且底栏 `sm:hidden`，没有桌面导航；
 * 这里在页面列顶部补一条与移动端同序的静态导航，保证「助手」不是移动端专属入口。
 * 只在一级页渲染，二级页由 UserNavShell 隐藏。
 */
export function DesktopPrimaryNav({
  activeTab,
  assistantEnabled = false,
  className,
}: DesktopPrimaryNavProps): React.JSX.Element {
  const tabs = getVisiblePrimaryTabs(assistantEnabled);

  return (
    <nav
      aria-label="主导航"
      className={cn(
        'mx-auto hidden h-11 w-full max-w-md items-center gap-1 border-b border-app-border/60 bg-app-bg/95 px-2 backdrop-blur-md sm:flex',
        className,
      )}
    >
      {tabs.map((tab) => {
        const Icon = ICONS[tab.key];
        const isActive = activeTab === tab.key;
        return (
          <Link
            key={tab.key}
            href={tab.route}
            prefetch={tab.key !== 'statistics'}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs transition-colors',
              isActive
                ? 'bg-primary/10 font-semibold text-primary'
                : 'font-medium text-text-muted hover:bg-app-card-subtle hover:text-text-main',
            )}
          >
            <Icon size={15} strokeWidth={isActive ? 2.4 : 1.8} aria-hidden="true" />
            <span className="whitespace-nowrap">{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
