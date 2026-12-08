/**
 * 把后端业务码、流中 error 事件和客户端异常映射为可展示的“发生了什么 + 能做什么”。
 *
 * 业务码来源：docs/api/AI助手接口.md §7。文案不包含 Key、请求头、堆栈或内部地址。
 */

export type AiErrorKind =
  | 'invalid-base-url'
  | 'invalid-message'
  | 'session-expired'
  | 'request-too-large'
  | 'rate-limited'
  | 'key-invalid'
  | 'models-unsupported'
  | 'model-missing'
  | 'context-too-long'
  | 'content-filtered'
  | 'invalid-request'
  | 'server-error'
  | 'bad-response'
  | 'empty-response'
  | 'response-too-large'
  | 'redirect'
  | 'unreachable'
  | 'interrupted'
  | 'disabled'
  | 'connect-timeout'
  | 'first-byte-timeout'
  | 'idle-timeout'
  | 'total-timeout'
  | 'network'
  | 'offline'
  | 'storage'
  | 'unknown';

export interface AiErrorDisplay {
  kind: AiErrorKind;
  title: string;
  message: string;
  action: string;
  retryable: boolean;
}

export interface AiErrorInput {
  code?: number | null;
  reason?: string | null;
  retryAfterSeconds?: number | null;
  httpStatus?: number | null;
  detail?: string | null;
  /** 客户端本地产生的异常类型，优先级高于 code。 */
  kind?:
    | 'network'
    | 'connect-timeout'
    | 'first-byte-timeout'
    | 'idle-timeout'
    | 'total-timeout'
    | 'bad-response'
    | 'empty-response'
    | 'interrupted'
    | 'offline'
    | 'storage';
}

function withRetryWait(base: string, retryAfterSeconds: number | null | undefined): string {
  return typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0
    ? `${base}，请 ${Math.ceil(retryAfterSeconds)} 秒后重试`
    : `${base}，请稍后重试`;
}

/** 后端 detail 只展示一行，最多 120 字符，避免长段错误说明撑破气泡。 */
export function sanitizeAiDetail(detail: string | null | undefined): string | null {
  if (!detail) return null;
  const singleLine = detail.replace(/\s+/g, ' ').trim();
  if (singleLine.length === 0) return null;
  return Array.from(singleLine).slice(0, 120).join('');
}

export function mapAiError(input: AiErrorInput): AiErrorDisplay {
  const detail = sanitizeAiDetail(input.detail);

  switch (input.kind) {
    case 'offline':
      return {
        kind: 'offline',
        title: '当前处于离线状态',
        message: '恢复网络后再发送消息；本条不会进入离线队列。',
        action: '恢复网络后重试',
        retryable: false,
      };
    case 'network':
      return {
        kind: 'network',
        title: '无法连接模型服务',
        message: '请检查接口地址、网络或跨域配置。',
        action: '检查后重试',
        retryable: true,
      };
    case 'connect-timeout':
      return {
        kind: 'connect-timeout',
        title: '连接超时',
        message: '15 秒内未能连接模型服务。',
        action: '重试',
        retryable: true,
      };
    case 'first-byte-timeout':
      return {
        kind: 'first-byte-timeout',
        title: '模型响应超时',
        message: '60 秒内未收到首个内容。',
        action: '重试或更换模型',
        retryable: true,
      };
    case 'idle-timeout':
      return {
        kind: 'idle-timeout',
        title: '响应超时',
        message: '生成过程中长时间没有新内容。',
        action: '重试',
        retryable: true,
      };
    case 'interrupted':
      return {
        kind: 'interrupted',
        title: '生成中断',
        message: '连接已断开，已生成的内容已保留。',
        action: '重试',
        retryable: true,
      };
    case 'empty-response':
      return {
        kind: 'empty-response',
        title: '模型未返回内容',
        message: '本次请求没有产生可展示的回复。',
        action: '重试',
        retryable: true,
      };
    case 'bad-response':
      return {
        kind: 'bad-response',
        title: '模型服务返回异常响应',
        message: '响应无法解析，请重试或更换模型。',
        action: '重试',
        retryable: true,
      };
    case 'total-timeout':
      return {
        kind: 'total-timeout',
        title: '请求超时',
        message: '本次对话总时长超过限制。',
        action: '重试或新建对话',
        retryable: true,
      };
    case 'storage':
      return {
        kind: 'storage',
        title: '本地历史保存失败',
        message: '关闭页面后可能丢失本次对话。',
        action: '清理空间或清空历史后重试',
        retryable: false,
      };
    default:
      break;
  }

  switch (input.code) {
    case 40071:
      return {
        kind: 'invalid-base-url',
        title: '接口地址无效',
        message: '请输入完整的绝对 URL。',
        action: '修改地址',
        retryable: false,
      };
    case 40072:
      return {
        kind: 'invalid-base-url',
        title: '接口地址不安全',
        message: '仅支持 HTTPS 模型服务地址。',
        action: '修改地址',
        retryable: false,
      };
    case 40073:
      return {
        kind: 'invalid-base-url',
        title: '接口地址无法解析',
        message: '请检查域名是否拼写正确。',
        action: '修改地址',
        retryable: false,
      };
    case 40074:
      return {
        kind: 'invalid-message',
        title: '对话内容不符合要求',
        message: '请新建对话，或删减当前输入后重试。',
        action: '新建对话',
        retryable: false,
      };
    case 40101:
      return {
        kind: 'session-expired',
        title: '登录状态已失效',
        message: '请重新登录后继续。',
        action: '重新登录',
        retryable: false,
      };
    case 41301:
      return {
        kind: 'request-too-large',
        title: '请求内容过大',
        message: '当前上下文超出限制，请新建对话或缩短输入。',
        action: '新建对话',
        retryable: false,
      };
    case 42901:
    case 42902:
      return {
        kind: 'rate-limited',
        title: '请求过于频繁',
        message: withRetryWait('请稍后再试', input.retryAfterSeconds),
        action: '稍后重试',
        retryable: true,
      };
    case 50201:
      return {
        kind: 'key-invalid',
        title: 'API Key 无效或无权限',
        message: '请到设置页更换 Key 后重新测试连接。',
        action: '去设置更换 Key',
        retryable: false,
      };
    case 50202:
      return {
        kind: 'models-unsupported',
        title: '该地址不支持模型列表',
        message: '可以手动输入模型名称后测试连接。',
        action: '手动输入模型',
        retryable: false,
      };
    case 50203:
      return {
        kind: 'model-missing',
        title: '模型不存在或已下线',
        message: '请重新获取模型列表，或更换模型。',
        action: '更换模型',
        retryable: false,
      };
    case 50204:
      if (input.reason === 'context_length') {
        return {
          kind: 'context-too-long',
          title: '当前对话过长',
          message: '模型无法处理当前上下文，请新建对话。',
          action: '新建对话',
          retryable: false,
        };
      }
      if (input.reason === 'content_filter') {
        return {
          kind: 'content-filtered',
          title: '内容被过滤',
          message: detail ?? '模型服务根据安全策略拒绝了该内容。',
          action: '修改问题或更换模型',
          retryable: false,
        };
      }
      return {
        kind: 'invalid-request',
        title: '模型服务拒绝了请求',
        message: detail ?? '请调整输入或更换模型后重试。',
        action: '调整后重试',
        retryable: true,
      };
    case 50205:
      return {
        kind: 'server-error',
        title: '模型服务暂时不可用',
        message: '可以稍后重试，或更换模型服务。',
        action: '重试或更换服务',
        retryable: true,
      };
    case 50206:
      return {
        kind: 'bad-response',
        title: '模型服务返回异常响应',
        message: '响应无法解析，请重试或更换模型。',
        action: '重试',
        retryable: true,
      };
    case 50207:
      return {
        kind: 'empty-response',
        title: '模型未返回内容',
        message: '本次请求没有产生可展示的回复。',
        action: '重试',
        retryable: true,
      };
    case 50208:
      return {
        kind: 'response-too-large',
        title: '响应内容超过限制',
        message: '请新建对话或缩短输入后重试。',
        action: '新建对话',
        retryable: false,
      };
    case 50209:
      return {
        kind: 'redirect',
        title: '模型服务返回重定向，已拒绝',
        message: '请更换模型服务地址。',
        action: '修改地址',
        retryable: false,
      };
    case 50210:
      return {
        kind: 'unreachable',
        title: '无法连接模型服务',
        message: '请检查地址、网络或跨域配置。',
        action: '检查后重试',
        retryable: true,
      };
    case 50211:
      return {
        kind: 'interrupted',
        title: '生成中断',
        message: '已生成的内容已保留，可重试继续。',
        action: '重试',
        retryable: true,
      };
    case 50301:
      return {
        kind: 'disabled',
        title: 'AI 转发暂未启用',
        message: '服务端尚未开启 AI 转发，请稍后再试。',
        action: '稍后再试',
        retryable: false,
      };
    case 50401:
      return {
        kind: 'connect-timeout',
        title: '连接超时',
        message: '15 秒内未能连接模型服务。',
        action: '重试',
        retryable: true,
      };
    case 50402:
      return {
        kind: 'first-byte-timeout',
        title: '模型响应超时',
        message: '60 秒内未收到首个内容。',
        action: '重试或更换模型',
        retryable: true,
      };
    case 50403:
      return {
        kind: 'idle-timeout',
        title: '响应超时',
        message: '生成过程中长时间没有新内容。',
        action: '重试',
        retryable: true,
      };
    case 50404:
      return {
        kind: 'total-timeout',
        title: '请求超时',
        message: '本次对话总时长超过限制。',
        action: '重试或新建对话',
        retryable: true,
      };
    default:
      break;
  }

  if (input.httpStatus === 413) {
    return {
      kind: 'request-too-large',
      title: '请求内容过大',
      message: '请新建对话或缩短输入。',
      action: '新建对话',
      retryable: false,
    };
  }

  return {
    kind: 'unknown',
    title: '请求失败',
    message: detail ?? '发生未知错误，请稍后重试。',
    action: '重试',
    retryable: true,
  };
}
