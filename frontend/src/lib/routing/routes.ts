export type AuthKind = 'user' | 'admin';

export const USER_LOGIN_ROUTE = '/user/login';
export const USER_REGISTER_ROUTE = '/user/register';
export const ADMIN_LOGIN_ROUTE = '/admin/login';

export function isUserRoute(pathname: string): boolean {
  return pathname === '/user' || pathname.startsWith('/user/');
}

export function isAdminRoute(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

export function getLoginRoute(kind: AuthKind): string {
  return kind === 'admin' ? ADMIN_LOGIN_ROUTE : USER_LOGIN_ROUTE;
}

export function getDefaultRoute(kind: AuthKind): string {
  return kind === 'admin' ? '/admin' : '/user';
}

/**
 * 只允许邀请页把 token/action 带过登录流程。
 * 其他页面即使手工构造 redirect，也会被丢弃查询串，避免开放重定向或参数注入。
 */
const REDIRECT_QUERY_ALLOWLIST: Record<string, readonly string[]> = {
  '/user/invitations': ['token', 'action'],
};

function safePathname(pathname: string, kind: AuthKind): string | null {
  if (
    !pathname.startsWith('/') ||
    pathname.startsWith('//') ||
    pathname.includes('\\') ||
    pathname.includes('/../')
  ) {
    return null;
  }
  if (kind === 'admin') {
    return isAdminRoute(pathname) && pathname !== ADMIN_LOGIN_ROUTE ? pathname : null;
  }
  return isUserRoute(pathname) && pathname !== USER_LOGIN_ROUTE && pathname !== USER_REGISTER_ROUTE
    ? pathname
    : null;
}

export function getSafeRedirectTarget(
  target: string | null | undefined,
  kind: AuthKind,
): string {
  const fallback = getDefaultRoute(kind);
  if (!target) return fallback;
  // 先拒绝路径穿越和反斜杠，再交给 URL 解析；否则 /user/../admin 会被规范化成 /admin。
  if (target.includes('/../') || target.includes('\\')) return fallback;

  // 用固定 base 解析，拒绝绝对 URL 和协议相对地址。
  let parsed: URL;
  try {
    parsed = new URL(target, 'https://jizhang.invalid');
  } catch {
    return fallback;
  }
  if (parsed.origin !== 'https://jizhang.invalid') return fallback;

  const pathname = parsed.pathname;
  const validatedPath = safePathname(pathname, kind);
  if (!validatedPath) return fallback;

  const allowedKeys = REDIRECT_QUERY_ALLOWLIST[validatedPath] ?? [];
  const kept = new URLSearchParams();
  for (const key of allowedKeys) {
    const value = parsed.searchParams.get(key);
    if (value) kept.set(key, value);
  }
  return kept.size > 0 ? `${validatedPath}?${kept.toString()}` : validatedPath;
}

export function getLoginRedirectUrl(
  kind: AuthKind,
  pathname: string,
  search?: string,
): string {
  const target = getSafeRedirectTarget(`${pathname}${search ?? ''}`, kind);
  return `${getLoginRoute(kind)}?redirect=${encodeURIComponent(target)}`;
}

export function shouldProtectRoute(pathname: string): boolean {
  if (isUserRoute(pathname)) {
    return pathname !== '/user/login' && pathname !== '/user/register';
  }
  if (isAdminRoute(pathname)) {
    return pathname !== '/admin/login';
  }
  return false;
}

/**
 * 二期底部主导航固定为三项：账本、统计、我的（二期需求 5.1）。
 * 第七期在 AI 助手开启且配置有效时增加第四个「助手」入口。
 *
 * 变化点：
 * - 移除独立「明细」入口，账本页即明细
 * - 移除底栏中央「记账」入口，记账只保留账本页 FAB
 * - 移除「资产」入口，二期没有资产功能
 */
export type UserPrimaryTab = 'ledger' | 'statistics' | 'assistant' | 'profile';

/**
 * 主导航项定义。
 * label/route 供移动端底栏与桌面顶部条共用；requiresAssistant 控制 AI 关闭时是否出现。
 */
export interface PrimaryTabDefinition {
  key: UserPrimaryTab;
  label: string;
  route: string;
  /** 仅当 AI 助手已开启且配置有效时显示。 */
  requiresAssistant: boolean;
}

/** 主导航的唯一顺序事实源；移动端底栏与桌面顶部条都从这里派生。 */
export const USER_PRIMARY_TABS: readonly PrimaryTabDefinition[] = [
  { key: 'ledger', label: '账本', route: '/user', requiresAssistant: false },
  { key: 'statistics', label: '统计', route: '/user/statistics', requiresAssistant: false },
  { key: 'assistant', label: '助手', route: '/user/assistant', requiresAssistant: true },
  { key: 'profile', label: '我的', route: '/user/profile', requiresAssistant: false },
];

export const USER_PRIMARY_TAB_ROUTES: Record<string, UserPrimaryTab> = {
  '/user': 'ledger',
  '/user/statistics': 'statistics',
  '/user/assistant': 'assistant',
  '/user/profile': 'profile',
};

/** 按 AI 启用状态过滤主导航项，保持固定顺序；关闭时不留占位或禁用项。 */
/**
 * 按 AI 启用状态过滤主导航项，保持固定顺序。
 * 关闭时直接不返回 assistant，不渲染禁用态或占位项。
 */
export function getVisiblePrimaryTabs(assistantEnabled: boolean): PrimaryTabDefinition[] {
  return USER_PRIMARY_TABS.filter((tab) => assistantEnabled || !tab.requiresAssistant);
}

export function isUserPrimaryTabRoute(pathname: string): boolean {
  const normalized = pathname.replace(/\/$/, '') || '/';
  return Object.prototype.hasOwnProperty.call(USER_PRIMARY_TAB_ROUTES, normalized);
}

export function getUserPrimaryTab(pathname: string): UserPrimaryTab | null {
  const normalized = pathname.replace(/\/$/, '') || '/';
  return USER_PRIMARY_TAB_ROUTES[normalized] ?? null;
}

