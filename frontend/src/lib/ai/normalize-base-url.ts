/**
 * Base URL 校验与归一。
 *
 * 规则与后端保持一致（docs/api/AI助手接口.md §4.1）：
 * - 绝对 URL，只允许 https；开发环境额外允许 localhost/127.0.0.1 的 http；
 * - 去除首尾空白与末尾 `/`；
 * - 路径为空或只有 `/` 时补 `/v1`；已有路径不重复拼接；
 * - 不接受账号密码、查询串和片段。
 *
 * 注意：真正保存以服务端返回的 baseUrl 为准；这里只做即时校验与预览。
 */

export type BaseUrlErrorCode =
  | 'EMPTY'
  | 'INVALID_URL'
  | 'CREDENTIALS'
  | 'QUERY_OR_HASH'
  | 'INSECURE_PROTOCOL';

export type NormalizeBaseUrlResult =
  | { ok: true; baseUrl: string }
  | { ok: false; code: BaseUrlErrorCode };

export interface NormalizeBaseUrlOptions {
  /** 是否允许本机 http 调试地址；默认生产环境不允许。 */
  allowInsecureLocalhost?: boolean;
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '[::1]';
}

function defaultAllowInsecureLocalhost(): boolean {
  return process.env.NODE_ENV !== 'production';
}

/**
 * 校验并归一 Base URL。
 * 规则：绝对 URL；生产只允许 https，开发额外允许本机 http；去掉末尾斜杠；
 * 空路径补 /v1；拒绝账号密码、查询串和片段。真正保存时以服务端返回的 baseUrl 为准。
 */
export function normalizeBaseUrl(
  input: string,
  options: NormalizeBaseUrlOptions = {},
): NormalizeBaseUrlResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) return { ok: false, code: 'EMPTY' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: 'INVALID_URL' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, code: 'INVALID_URL' };
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false, code: 'CREDENTIALS' };
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    return { ok: false, code: 'QUERY_OR_HASH' };
  }

  if (parsed.protocol === 'http:') {
    const allowed = options.allowInsecureLocalhost ?? defaultAllowInsecureLocalhost();
    if (!allowed || !isLoopbackHostname(parsed.hostname)) {
      return { ok: false, code: 'INSECURE_PROTOCOL' };
    }
  }

  const rawPath = parsed.pathname.replace(/\/+$/, '');
  const pathname = rawPath.length === 0 ? '/v1' : rawPath;
  return { ok: true, baseUrl: `${parsed.origin}${pathname}` };
}

/** 设置页“实际请求地址”预览：模型列表固定为 `{baseUrl}/models`。 */
/**
 * 设置页展示最终请求地址：模型列表固定为 {baseUrl}/models。
 */
export function previewModelsUrl(baseUrl: string): string {
  return `${baseUrl}/models`;
}
