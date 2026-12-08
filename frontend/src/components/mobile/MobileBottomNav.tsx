'use client';

import * as React from 'react';
import Link from 'next/link';
import { BarChart3, NotebookTabs, Sparkles, User } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  getVisiblePrimaryTabs,
  type PrimaryTabDefinition,
  type UserPrimaryTab,
} from '@/lib/routing/routes';

export type NavTab = UserPrimaryTab;

const ICONS: Record<UserPrimaryTab, typeof NotebookTabs> = {
  ledger: NotebookTabs,
  statistics: BarChart3,
  assistant: Sparkles,
  profile: User,
};

/**
 * 移动端底部主导航属性。
 * assistantEnabled=false 时只渲染三项，不保留占位或禁用项。
 */
export interface MobileBottomNavProps {
  activeTab: NavTab;
  /** AI 助手开启且配置有效时为四项；关闭时不留禁用项。 */
  assistantEnabled?: boolean;
  onTabChange?: (tab: NavTab) => void;
  className?: string;
}

/**
 * 移动端底部导航。
 * 图标与文案来自共享主导航配置，保证与桌面顶部条顺序一致；四项时等宽排列。
 */
export function MobileBottomNav({
  activeTab,
  assistantEnabled = false,
  onTabChange,
  className,
}: MobileBottomNavProps): React.JSX.Element {
  // 每次渲染按启用状态取导航项；开关变化后无需刷新页面即可增减入口。
  const tabs: PrimaryTabDefinition[] = getVisiblePrimaryTabs(assistantEnabled);

  return (
    <nav
      className={cn(
        'fixed inset-x-0 bottom-0 z-40 border-t border-app-border bg-app-card/95 pb-safe backdrop-blur-md select-none transition-all sm:hidden',
        className,
      )}
      aria-label="底部主导航"
    >
      <div className="flex h-16 items-center justify-around px-2">
        {tabs.map((tab) => {
          const Icon = ICONS[tab.key];
          const isActive = activeTab === tab.key;

          return (
            <Link
              key={tab.key}
              href={tab.route}
              prefetch={tab.key !== 'statistics'}
              onClick={() => onTabChange?.(tab.key)}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex flex-1 flex-col items-center justify-center py-1 transition-colors',
                isActive ? 'text-primary' : 'text-text-muted hover:text-text-main',
              )}
            >
              <Icon size={20} strokeWidth={isActive ? 2.4 : 1.8} />
              <span
                className={cn(
                  'mt-1 whitespace-nowrap text-[11px]',
                  isActive ? 'font-semibold text-primary' : 'font-normal',
                )}
              >
                {tab.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
