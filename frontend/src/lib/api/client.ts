import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { toApiError } from './errors';
import { resolveApiBaseUrl } from './api-base';
import { createRefreshQueue } from './refresh-queue';

interface RetriableRequestConfig extends InternalAxiosRequestConfig {
  _authRetry?: boolean;
}

export interface ApiClientOptions {
  refreshPath: string;
  skipRefreshPaths?: string[];
  onRefreshFailure: () => void;
  /**
   * 自定义刷新实现。提供时与 Axios、SSE 共用同一个单飞 promise，
   * 避免并发刷新触发 refresh token 轮换竞争。
   */
  refresh?: () => Promise<void>;
}

export function shouldSkipAuthRefresh(
  url: string | undefined,
  paths: readonly string[],
): boolean {
  return paths.some((path) => url === path || url?.startsWith(`${path}?`));
}

export function createApiClient(options: ApiClientOptions): AxiosInstance {
  const client = axios.create({
    // 与 SSE 共用同一基址；本地开发直连后端，生产走同源 /api。
    baseURL: resolveApiBaseUrl(),
    timeout: 10000,
    withCredentials: true,
    headers: {
      'Content-Type': 'application/json',
    },
  });
  const refreshClient = axios.create({
    // 刷新请求也必须用同一基址，否则本地开发会把 refresh 打到 Next。
    baseURL: resolveApiBaseUrl(),
    timeout: 10000,
    withCredentials: true,
    headers: {
      'Content-Type': 'application/json',
    },
  });
  const refreshQueue = createRefreshQueue();
  let authFailureNotified = false;

  const notifyAuthFailure = (): void => {
    if (authFailureNotified) return;
    authFailureNotified = true;
    options.onRefreshFailure();
  };

  client.interceptors.response.use(
    (response: AxiosResponse) => {
      // 登录成功后允许下一次会话再次执行失效处理。
      if (shouldSkipAuthRefresh(response.config.url, options.skipRefreshPaths ?? [])) {
        authFailureNotified = false;
      }
      return response;
    },
    async (error: unknown) => {
      const responseStatus = axios.isAxiosError(error) ? error.response?.status : undefined;
      const requestConfig = axios.isAxiosError(error)
        ? (error.config as RetriableRequestConfig | undefined)
        : undefined;
      const isAuthRequest = shouldSkipAuthRefresh(requestConfig?.url, [
        options.refreshPath,
        ...(options.skipRefreshPaths ?? []),
      ]);

      if (
        responseStatus !== 401 ||
        isAuthRequest
      ) {
        return Promise.reject(toApiError(error));
      }

      if (requestConfig === undefined) {
        notifyAuthFailure();
        return Promise.reject(toApiError(error));
      }

      // 刷新成功后重放仍返回 401，说明当前会话已经不可恢复，必须全局退出。
      if (requestConfig._authRetry === true) {
        notifyAuthFailure();
        return Promise.reject(toApiError(error));
      }

      requestConfig._authRetry = true;
      try {
        if (options.refresh) {
          // 即使调用方传入的是自定义刷新，也要经过队列，保证同一客户端只刷新一次。
          await refreshQueue.run(options.refresh);
        } else {
          await refreshQueue.run(async () => {
            await refreshClient.post(options.refreshPath);
          });
        }
        return client.request(requestConfig as AxiosRequestConfig);
      } catch (refreshError) {
        notifyAuthFailure();
        return Promise.reject(toApiError(refreshError));
      }
    },
  );

  return client;
}
