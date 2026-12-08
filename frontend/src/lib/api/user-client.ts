import { createApiClient } from './client';
import { getLoginRedirectUrl } from '@/lib/routing/routes';
import { useUserAuthStore } from '@/store/userAuthStore';

export const USER_REFRESH_PATH = '/auth/refresh';

function handleUserRefreshFailure(): void {
  useUserAuthStore.getState().clear();
  if (
    typeof window !== 'undefined' &&
    window.location.pathname !== '/user/login' &&
    window.location.pathname !== '/user/register' &&
    window.location.pathname !== '/user/invitations'
  ) {
    window.location.replace(
      getLoginRedirectUrl('user', window.location.pathname, window.location.search),
    );
  }
}

export const userClient = createApiClient({
  refreshPath: USER_REFRESH_PATH,
  skipRefreshPaths: ['/auth/login', '/auth/register'],
  onRefreshFailure: handleUserRefreshFailure,
  refresh: () => refreshUserSession(),
});

/** SSE 等非 Axios 请求遇到 401 时复用同一刷新流程，避免并发轮换 refresh token。 */
let refreshInFlight: Promise<void> | null = null;

export function refreshUserSession(): Promise<void> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = userClient
    .post(USER_REFRESH_PATH)
    .then(() => undefined)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

/** 刷新失败后的统一退出：清会话并跳登录；SSE 的 40101 也复用它。 */
export function notifyUserSessionExpired(): void {
  handleUserRefreshFailure();
}
