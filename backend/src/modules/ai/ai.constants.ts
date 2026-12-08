/** AI 助手转发模块的固定文案、上限与协议常量。 */
/** 固定系统提示词；声明本期不读取账本数据，客户端不能覆盖。 */
export const AI_SYSTEM_PROMPT = [
  '你是小宝记账应用内的通用 AI 助手。',
  '你不知道也无法读取用户的账本、账单、账户、统计、成员或任何财务数据；',
  '当用户询问这些内容时，明确说明本期不支持账本数据问答，并建议后续版本再试。',
  '回答使用与用户相同的语言；涉及财务、投资、税务或法律问题时，提醒内容仅供参考，不构成专业建议。',
  '不要声称已读取或修改任何账本数据。',
].join('');

/** DTO 层的基础长度上限；Service 仍会在归一化后再次拒绝空值。 */
export const AI_MAX_BASE_URL_LENGTH = 2048;
export const AI_MAX_API_KEY_LENGTH = 4096;
export const AI_MAX_MODEL_LENGTH = 200;
export const AI_MAX_MESSAGES = 40;
export const AI_MAX_MESSAGE_LENGTH = 8000;
export const AI_MAX_TOTAL_MESSAGE_LENGTH = 16000;

/** 上游错误体最多读取 64 KiB，避免异常响应拖垮转发。 */
export const AI_MAX_ERROR_BODY_BYTES = 64 * 1024;

/** 本项目对前端暴露的 SSE 事件名，不透传上游 OpenAI 原始分片。 */
export const AI_SSE_EVENT = {
  META: 'meta',
  TOOL: 'tool',
  DELTA: 'delta',
  DONE: 'done',
  ERROR: 'error',
} as const;

export const AI_SSE_HEARTBEAT = ': ping\n\n';

export const AI_UPSTREAM_USER_AGENT = 'XiaobaoJizhang-AI-Proxy/1.0';

export const AI_ERROR_CODES = {
  INVALID_REQUEST: 40001,
  INVALID_BASE_URL: 40071,
  UNSAFE_BASE_URL: 40072,
  UNRESOLVABLE_BASE_URL: 40073,
  INVALID_MESSAGES: 40074,
  INVALID_LEDGER_MODE: 40075,
  TOOL_LIMIT_EXCEEDED: 40084,
  LEDGER_ACCESS_DENIED: 40311,
  RATE_LIMITED: 42901,
  UPSTREAM_RATE_LIMITED: 42902,
  TOOL_RATE_LIMITED: 42903,
  UPSTREAM_UNAUTHORIZED: 50201,
  MODELS_UNSUPPORTED: 50202,
  MODEL_NOT_FOUND: 50203,
  UPSTREAM_REJECTED: 50204,
  UPSTREAM_UNAVAILABLE: 50205,
  UPSTREAM_INVALID_RESPONSE: 50206,
  EMPTY_RESPONSE: 50207,
  RESPONSE_TOO_LARGE: 50208,
  UPSTREAM_REDIRECT: 50209,
  NETWORK_ERROR: 50210,
  STREAM_INTERRUPTED: 50211,
  MODEL_TOOLS_UNSUPPORTED: 50212,
  TOOL_EXECUTION_FAILED: 50213,
  DISABLED: 50301,
  CONNECT_TIMEOUT: 50401,
  FIRST_BYTE_TIMEOUT: 50402,
  IDLE_TIMEOUT: 50403,
  TOTAL_TIMEOUT: 50404,
  TOOL_TIMEOUT: 50405,
} as const;

/** 所有可返回给前端的 AI 业务码联合类型；HTTP 状态由 ai.errors 统一推导。 */
export type AiErrorCode = (typeof AI_ERROR_CODES)[keyof typeof AI_ERROR_CODES];

export const AI_ERROR_MESSAGES: Record<AiErrorCode, string> = {
  [AI_ERROR_CODES.INVALID_REQUEST]: '请求参数校验失败',
  [AI_ERROR_CODES.INVALID_BASE_URL]: '接口地址无效',
  [AI_ERROR_CODES.UNSAFE_BASE_URL]: '该地址不允许访问，请使用公网 HTTPS 服务地址',
  [AI_ERROR_CODES.UNRESOLVABLE_BASE_URL]: '接口地址无法解析',
  [AI_ERROR_CODES.INVALID_MESSAGES]: '对话消息不符合约定',
  [AI_ERROR_CODES.INVALID_LEDGER_MODE]: '账本数据模式参数不合法',
  [AI_ERROR_CODES.TOOL_LIMIT_EXCEEDED]: '本次查询次数过多，请缩小问题范围',
  [AI_ERROR_CODES.LEDGER_ACCESS_DENIED]: '账本不可用或无访问权限',
  [AI_ERROR_CODES.RATE_LIMITED]: '请求过于频繁，请稍后再试',
  [AI_ERROR_CODES.UPSTREAM_RATE_LIMITED]: '请求过于频繁或额度不足',
  [AI_ERROR_CODES.TOOL_RATE_LIMITED]: '账本查询过于频繁，请稍后再试',
  [AI_ERROR_CODES.UPSTREAM_UNAUTHORIZED]: 'API Key 无效或无权限',
  [AI_ERROR_CODES.MODELS_UNSUPPORTED]: '该地址不支持模型列表',
  [AI_ERROR_CODES.MODEL_NOT_FOUND]: '模型不存在或已下线',
  [AI_ERROR_CODES.UPSTREAM_REJECTED]: '模型服务拒绝了请求',
  [AI_ERROR_CODES.UPSTREAM_UNAVAILABLE]: '模型服务暂时不可用',
  [AI_ERROR_CODES.UPSTREAM_INVALID_RESPONSE]: '模型服务返回了无法解析的响应',
  [AI_ERROR_CODES.EMPTY_RESPONSE]: '模型未返回内容',
  [AI_ERROR_CODES.RESPONSE_TOO_LARGE]: '模型响应超过大小限制',
  [AI_ERROR_CODES.UPSTREAM_REDIRECT]: '模型服务返回了不安全的跳转',
  [AI_ERROR_CODES.NETWORK_ERROR]: '无法连接模型服务',
  [AI_ERROR_CODES.STREAM_INTERRUPTED]: '模型响应中断',
  [AI_ERROR_CODES.MODEL_TOOLS_UNSUPPORTED]: '当前模型不支持账本数据查询',
  [AI_ERROR_CODES.TOOL_EXECUTION_FAILED]: '账本查询失败，请稍后重试',
  [AI_ERROR_CODES.DISABLED]: 'AI 转发暂未启用',
  [AI_ERROR_CODES.CONNECT_TIMEOUT]: '连接超时',
  [AI_ERROR_CODES.FIRST_BYTE_TIMEOUT]: '模型响应超时',
  [AI_ERROR_CODES.IDLE_TIMEOUT]: '模型响应超时',
  [AI_ERROR_CODES.TOTAL_TIMEOUT]: '请求总时长超时',
  [AI_ERROR_CODES.TOOL_TIMEOUT]: '账本查询超时，请重试',
};

export const AI_RATE_LIMIT_WINDOW_MS = 60_000;
