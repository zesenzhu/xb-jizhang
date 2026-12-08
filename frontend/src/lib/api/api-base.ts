/**
 * API 基址的唯一解析入口。
 *
 * Axios 和 SSE（fetch）必须使用同一个 base：
 * - 本地开发通过 `NEXT_PUBLIC_API_URL=http://localhost:8091/api` 直连后端；
 * - 生产为 `/api`，由同源 Nginx 反向代理。
 * 只写相对 `/api` 会让浏览器 fetch 打到 Next 开发服务器并得到 404。
 */
export const DEFAULT_API_BASE_URL = '/api';

/**
 * 解析 API 基址：
 * - 缺省或空值回退到同源 /api；
 * - 去掉末尾斜杠，避免拼出 //ai/chat；
 * - Axios 与 SSE 必须共用本函数，否则本地开发会出现一个通、一个 404。
 */
export function resolveApiBaseUrl(
  value: string | undefined = process.env.NEXT_PUBLIC_API_URL,
): string {
  const trimmed = (value ?? '').trim();
  if (trimmed.length === 0) return DEFAULT_API_BASE_URL;
  return trimmed.replace(/\/+$/, '');
}
