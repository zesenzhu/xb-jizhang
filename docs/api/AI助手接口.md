---
title: 小宝记账 AI 助手接口
type: api
status: implemented
version: 0.4
owner: 后端
updatedAt: 2026-12-08
related:
  - ./接口约定.md
  - ../迭代/第七期AI助手接入/产品需求.md
  - ../迭代/第七期AI助手接入/后端技术方案.md
  - ../迭代/第八期AI账本数据问答/产品需求.md
  - ../迭代/第八期AI账本数据问答/后端技术方案.md
  - ../architecture/AI助手转发网关设计.md
  - ../architecture/AI账本数据问答工具设计.md
  - ../architecture/后端功能设计.md
---

# 小宝记账 AI 助手接口

## 1. 文档范围

本文档定义第七期 AI 助手的通用转发接口（模型列表、测试连接、流式对话），以及第八期在 `POST /api/ai/chat` 上扩展的账本数据模式。认证、统一响应外壳、错误码分段和日志约定以[接口约定](./接口约定.md)为准；本文档只补充 AI 转发领域的路径、字段、SSE 事件、错误映射和隐私约束。

**实现状态：** 第七期通用转发已实现（2026-12-07）；第八期账本数据模式、工具事件和引用已实现（2026-12-08），自动化测试覆盖服务端工具链，真实工具调用模型和前端引用跳转联调待执行。

## 2. 认证与安全约束

- 三个接口都要求有效用户登录态，沿用 HttpOnly Cookie `access_token` 和 `AuthGuard`；通用模式不使用账本成员权限，账本数据模式额外校验 `ledgerId` 的 `ACTIVE` 成员关系。
- 请求使用 JSON Body 和同源 Cookie，沿用全站 `SameSite=Lax` 约束；当前全站尚未增加 CSRF Token，AI 接口与现有状态变更接口保持一致，部署侧必须保证同源和 HTTPS。
- 通用模式不接收请求体中的 `userId`、`ledgerId`，也不把任何账本数据发送给模型服务。
- 账本数据模式必须同时携带 `dataAccess: true` 和合法 `ledgerId`；服务端按当前用户重新校验该账本的 `ACTIVE` 成员关系，`ledgerId` 不进入模型上下文，模型也不能指定其他账本。
- Base URL 和 API Key 只放在请求体。禁止放进查询参数、路径、Cookie、请求头透传或前端路由；服务端不把 Key 回显给前端。
- 服务端只在本次请求内存中使用 Base URL、Key 和消息正文，不写入 PostgreSQL、Redis、磁盘、队列或错误上报，不缓存凭证。
- 所有响应设置 `Cache-Control: no-store`；SSE 额外设置 `X-Accel-Buffering: no`，避免代理缓存或缓冲。
- 上游鉴权失败统一返回业务码 `50201`，不使用本项目 401，避免前端把“模型 Key 无效”误判为登录失效。
- 请求体默认上限 100 KiB；对话消息另有字符级上限，见 §6.2。
- 该接口是用户自带模型服务的通用转发，不内置模型、不代付 token、不提供厂商专用适配。

## 3. 接口总览

| 方法 | 路径 | 登录要求 | 说明 | 成功状态 | 响应形态 |
| --- | --- | --- | --- | --- | --- |
| `POST` | `/api/ai/models` | 是 | 归一化 Base URL 并获取模型列表 | `200` | JSON 外壳 |
| `POST` | `/api/ai/test` | 是 | 测试地址、Key 和模型是否可用 | `200` | JSON 外壳 |
| `POST` | `/api/ai/chat` | 是 | 流式对话；可选账本数据模式 | `200` | `text/event-stream` |

### 3.1 与需求示例的差异

需求 §8.2 的示例写法是 `GET /api/ai/models`。本期定为 `POST /api/ai/models`，原因是 GET 只能把 Key 放进查询串或自定义请求头：查询串会进入访问日志、浏览器历史和代理日志，自定义请求头容易被网关丢弃或额外记录。改为请求体后，Key 不进入任何 URL。产品行为不变。

需求只列出“模型列表”和“对话”两个上游调用。本期新增 `POST /api/ai/test` 承载“测试连接”：手动模型无法通过模型列表确认可用性，需要一次 `max_tokens: 1` 的最小对话请求；由服务端固定参数和超时，比前端复用流式对话更可控。

## 4. 获取模型列表

### 4.1 `POST /api/ai/models`

#### 请求体

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `baseUrl` | `string` | 是 | 绝对 URL；1–2048 字符；去除首尾空白和末尾 `/`；生产只允许 `https://` |
| `apiKey` | `string` | 是 | 1–4096 字符；去除首尾空白；不得为空 |

示例：

```json
{
  "baseUrl": "https://api.example.com",
  "apiKey": "sk-****"
}
```

#### 地址归一

- 路径为空或只有 `/`：补 `/v1`，例如 `https://api.example.com` → `https://api.example.com/v1`；
- 已包含路径：按用户填写使用，不重复拼接版本段；
- 拒绝 URL 中的账号密码、查询串和片段；
- 最终上游地址为 `{归一化 baseUrl}/models`；
- 响应返回归一化后的 `baseUrl`，前端应保存该值并用于地址预览。

#### 成功响应

```json
{
  "success": true,
  "code": 0,
  "message": "操作成功",
  "data": {
    "baseUrl": "https://api.example.com/v1",
    "models": ["deepseek-chat", "deepseek-reasoner"]
  }
}
```

- 模型按上游 `data[].id` 解析，过滤空字符串并按首次出现顺序去重；
- 上游返回空数组合法，`models` 为 `[]`，前端提示“服务未返回模型”并允许手动输入；
- 模型数量、名称长度不在接口层截断，前端按需求支持搜索和手动输入。

#### 失败响应

| 场景 | HTTP | 业务码 | `message` |
| --- | --- | --- | --- |
| 地址非法 | 400 | 40071 | 接口地址无效 |
| 地址协议或主机不安全 | 400 | 40072 | 该地址不允许访问，请使用公网 HTTPS 服务地址 |
| 域名无法解析 | 400 | 40073 | 接口地址无法解析 |
| 请求体字段校验失败 | 400 | 40001 | 请求参数校验失败 |
| 本服务限流 | 429 | 42901 | 请求过于频繁，请稍后再试 |
| 上游 401/403 | 502 | 50201 | API Key 无效或无权限 |
| 上游 404/405 | 502 | 50202 | 该地址不支持模型列表 |
| 上游 429 | 429 | 42902 | 请求过于频繁或额度不足 |
| 上游 5xx | 502 | 50205 | 模型服务暂时不可用 |
| 上游响应无法解析 | 502 | 50206 | 模型服务返回了无法解析的响应 |
| 网络/DNS/TLS 失败 | 502 | 50210 | 无法连接模型服务 |
| 连接超时 | 504 | 50401 | 连接超时 |
| 首包超时 | 504 | 50402 | 模型响应超时 |

模型列表请求失败时不返回伪造列表，也不写入任何配置。前端按业务码区分“Key 无效”“不支持模型列表”“稍后重试”和“手动输入”。

## 5. 测试连接

### 5.1 `POST /api/ai/test`

#### 请求体

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `baseUrl` | `string` | 是 | 同 §4.1 |
| `apiKey` | `string` | 是 | 同 §4.1 |
| `model` | `string` | 是 | 1–200 字符；去除首尾空白 |

示例：

```json
{
  "baseUrl": "https://api.example.com/v1",
  "apiKey": "sk-****",
  "model": "deepseek-chat"
}
```

#### 成功响应

```json
{
  "success": true,
  "code": 0,
  "message": "操作成功",
  "data": {
    "ok": true,
    "baseUrl": "https://api.example.com/v1",
    "model": "deepseek-chat",
    "checkedBy": "models"
  }
}
```

`checkedBy` 取值：

- `models`：模型列表可用且包含所选模型，测试直接成功；
- `chat`：模型列表不可用或为空，通过最小对话请求验证成功。

#### 判定顺序

1. 地址归一和安全校验；
2. 请求模型列表：
   - 列表包含所选模型 → 成功，`checkedBy: "models"`；
   - 列表不包含所选模型 → `50203`“模型不存在或已下线”；
   - 401/403 → `50201`；
   - 429、5xx、网络或超时 → 对应错误，不降级；
   - 404/405 或空列表 → 进入第 3 步；
3. 发送非流式最小请求：`POST {base}/chat/completions`，`{ model, messages: [{ role: "user", content: "ping" }], max_tokens: 1, stream: false }`：
   - 2xx 且存在 `choices` 数组 → 成功，`checkedBy: "chat"`；
   - 无 `choices` 或结构异常 → `50207`“模型未返回内容”。

测试连接总时长 20 秒，响应上限 256 KiB。测试成功或失败都不修改服务端状态，也不影响已有本地配置。

#### 失败响应

复用 §4.1 的错误码，另有：

| 场景 | HTTP | 业务码 | `message` |
| --- | --- | --- | --- |
| 所选模型不在列表中 | 502 | 50203 | 模型不存在或已下线 |
| 最小对话无有效响应 | 502 | 50207 | 模型未返回内容 |

## 6. 流式对话

### 6.1 `POST /api/ai/chat`

#### 请求体

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `baseUrl` | `string` | 是 | 同 §4.1 |
| `apiKey` | `string` | 是 | 同 §4.1 |
| `model` | `string` | 是 | 1–200 字符 |
| `messages` | `array` | 是 | 1–40 条；只允许 `user` 和 `assistant`；最后一条必须是 `user` |
| `dataAccess` | `boolean` | 否 | 第八期设计；`true` 表示启用账本只读工具，默认 `false` |
| `ledgerId` | `string` | 否 | 第八期设计；`dataAccess: true` 时必填，UUID，服务端校验当前用户 `ACTIVE` 成员关系 |
| `includeNotes` | `boolean` | 否 | 第八期设计；数据模式下是否允许读取备注，默认 `false` |

示例：

```json
{
  "baseUrl": "https://api.example.com/v1",
  "apiKey": "sk-****",
  "model": "deepseek-chat",
  "messages": [
    { "role": "user", "content": "你好" },
    { "role": "assistant", "content": "你好，有什么可以帮你？" },
    { "role": "user", "content": "解释一下复式记账" }
  ]
}
```

消息对象：

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `role` | `string` | 是 | `user` 或 `assistant`；不接受 `system` |
| `content` | `string` | 是 | 1–8000 字符；同一请求全部消息合计不超过 16000 字符 |

约束说明：

- 前端负责按需求选择最近 20 条或约 12000 字符的上下文；后端只做硬上限校验，不做静默截断；
- 固定系统提示词由后端在转发前插入，前端不能覆盖；
- 通用模式不发送用户 ID、账本 ID、账本名称、成员信息、设备标识或统计数据；数据模式只把当前账本的名称、币种、时区、角色和工具结果发送给模型，不发送账本 ID、用户 ID 或内部资源 ID；
- 不支持温度、`max_tokens`、推理等级、图片、语音或文件参数；前端不能提交 `tools`、`tool_choice` 或自定义工具参数，工具清单由服务端固定注入，未知字段会被全局 `ValidationPipe` 过滤。

#### 成功响应

HTTP `200`，响应头：

```text
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-store, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

客户端要求：浏览器原生 `EventSource` 只支持 GET 且不能携带请求体，因此前端必须用 `fetch` 读取 POST 响应的 `ReadableStream`，自行解析事件；停止生成使用 `AbortController`。

事件流示例：

```text
event: meta
data: {"model":"deepseek-chat"}

event: delta
data: {"content":"复式记账"}

event: delta
data: {"content":"的核心是"}

event: done
data: {"finishReason":"stop"}
```

事件定义：

| 事件 | 数据 | 说明 |
| --- | --- | --- |
| `meta` | `{ "model": string, "dataMode"?: boolean, "ledger"?: object }` | 流开始；数据模式额外返回账本名称、币种、时区、角色和只读标识，不含账本 ID |
| `delta` | `{ "content": string }` | 文本增量，可多次；前端按顺序追加 |
| `tool` | `{ "phase": "start" \| "done" \| "error", "label": string }` | 第八期设计；工具查询进度，只展示用户可读文案，不展示工具名、参数或内部 ID |
| `done` | `{ "finishReason": string, "citations"?: array, "dataAsOf"?: string }` | 生成结束；通常为 `stop`、`length` 或其他上游值；上游未给出时按 `stop`；`content_filter` 不走 `done`，见下条；数据模式附带引用和数据时间 |
| `error` | `{ "code": number, "message": string, "retryAfterSeconds": number \| null, "reason": string \| null }` | 流中错误，之后连接关闭 |

约定：

- 心跳为注释行 `: ping`，前端解析时应忽略；
- 通用模式只转发文本增量，不转发 `reasoning_content`、工具调用、图片、用量和原始 OpenAI 分片结构；数据模式的工具调用由后端执行并转成 `tool` 事件；
- `finishReason` 为 `content_filter` 时不输出 `done`，改为 `error`（50204，`reason: "content_filter"`）；
- 上游未收到 `[DONE]` 且没有 `finish_reason` 就断开时：已有内容则输出 `error`（50211，`message: "模型响应中断"`），无内容则输出 `error`（50207）；
- 前端停止生成时直接中止请求，服务端检测到连接关闭后销毁上游请求，不再补写事件；
- 流开始前的错误仍使用统一 JSON 错误外壳和对应 HTTP 状态；流开始后的错误只能通过 `error` 事件表达，HTTP 状态保持 `200`。

#### 流开始前的错误

| 场景 | HTTP | 业务码 |
| --- | --- | --- |
| 未登录 | 401 | 40101 |
| 字段或消息结构不合法 | 400 | 40001 / 40074 |
| 地址非法/不安全/无法解析 | 400 | 40071 / 40072 / 40073 |
| 本服务限流 | 429 | 42901 |
| 上游 401/403 | 502 | 50201 |
| 上游 404 且模型不存在 | 502 | 50203 |
| 上游其他 404 | 502 | 50204（`reason: "invalid_request"`） |
| 上游 400 上下文过长 | 502 | 50204（`reason: "context_length"`） |
| 上游 400 内容过滤 | 502 | 50204（`reason: "content_filter"`） |
| 上游其他 400/405/422 | 502 | 50204（`reason: "invalid_request"`） |
| 上游 429 | 429 | 42902 |
| 上游 5xx | 502 | 50205 |
| 上游响应格式异常 | 502 | 50206 |
| 空响应 | 502 | 50207 |
| 响应超限 | 502 | 50208 |
| 响应中断 | 502 | 50211 |
| 上游重定向 | 502 | 50209 |
| 网络/DNS/TLS 失败 | 502 | 50210 |
| 连接/首包/空闲/总时长超时 | 504 | 50401 / 50402 / 50403 / 50404 |

`40074` 专用于消息语义错误（最后一条不是 `user`、总量超限等）；字段级格式错误仍由 `40001` 返回 `data.details`。

#### 流中错误示例

```text
event: error
data: {"code":50205,"message":"模型服务暂时不可用","retryAfterSeconds":null,"reason":null}
```

## 7. 错误码与错误数据

### 7.1 错误码

| 业务码 | HTTP | 含义 | `data` 附加字段 |
| --- | --- | --- | --- |
| 40071 | 400 | 接口地址无效 | — |
| 40072 | 400 | 协议或主机不安全 | — |
| 40073 | 400 | 接口地址无法解析 | — |
| 40074 | 400 | 对话消息不符合约定 | — |
| 40075 | 400 | 数据模式参数组合非法 | — |
| 40084 | 400 | 工具调用次数或轮次超限 | — |
| 40311 | 403 | 账本不可用或无访问权限 | — |
| 42901 | 429 | 本服务限流 | `retryAfterSeconds` |
| 42902 | 429 | 模型服务限流 | `retryAfterSeconds` |
| 42903 | 429 | 账本工具调用限流 | `retryAfterSeconds` |
| 50201 | 502 | API Key 无效或无权限 | — |
| 50202 | 502 | 该地址不支持模型列表 | — |
| 50203 | 502 | 模型不存在或已下线 | — |
| 50204 | 502 | 模型服务拒绝了请求 | `reason`、可选 `detail` |
| 50205 | 502 | 模型服务暂时不可用 | — |
| 50206 | 502 | 上游响应格式异常 | — |
| 50207 | 502 | 模型未返回内容 | — |
| 50208 | 502 | 上游响应超过大小限制 | — |
| 50211 | 502 | 模型响应中断 | — |
| 50212 | 502 | 当前模型不支持工具调用 | — |
| 50213 | 502 | 账本工具执行失败 | — |
| 50209 | 502 | 上游返回重定向，已拒绝 | — |
| 50210 | 502 | 无法连接模型服务 | — |
| 50301 | 503 | AI 转发暂未启用 | — |
| 50401 | 504 | 连接超时 | — |
| 50402 | 504 | 首包超时 | — |
| 50403 | 504 | 响应超时 | — |
| 50404 | 504 | 请求总时长超时 | — |
| 50405 | 504 | 账本工具执行超时 | — |

`50204` 的 `reason` 取值：

- `context_length`：上下文超出模型限制，前端提示新建对话；
- `content_filter`：内容被模型服务安全策略拒绝；
- `invalid_request`：其他上游 400/422。

`detail` 为可选字段，来自上游错误说明，经过控制字符清理、截断到 200 字符并抹掉 API Key；不得包含完整请求头、堆栈或内部地址。前端只在需要时展示一行。

### 7.2 错误响应示例

```json
{
  "success": false,
  "code": 50201,
  "message": "API Key 无效或无权限",
  "data": null
}
```

限流响应示例：

```json
{
  "success": false,
  "code": 42901,
  "message": "请求过于频繁，请稍后再试",
  "data": {
    "retryAfterSeconds": 37
  }
}
```

限流响应同时携带 `Retry-After: 37` 响应头。

## 8. 限流、超时与大小限制

### 8.1 限流

| 接口 | 默认上限 | 窗口 | 超限 |
| --- | --- | --- | --- |
| `/api/ai/models` | 30 次 | 60 秒 | 429 / 42901 |
| `/api/ai/test` | 20 次 | 60 秒 | 429 / 42901 |
| `/api/ai/chat` | 20 次 | 60 秒 | 429 / 42901 |
| `/api/ai/chat` 内工具调用 | 60 次 | 60 秒 | 429 / 42903 |

- 按当前登录用户和接口分别计数；数据模式的工具调用单独计数，默认 60 次/分钟。
- 计数保存在后端进程内存，不写 Redis；多实例部署时每个实例单独计数；
- 超限返回 `Retry-After`，前端按秒数提示等待，不自动重试。

### 8.2 超时

| 阶段 | 默认值 | 失败码 |
| --- | --- | --- |
| 连接 | 15 秒 | 50401 |
| 首包 | 60 秒 | 50402 |
| 流式空闲 | 60 秒 | 50403 |
| 单次对话总时长 | 600 秒 | 50404 |
| 测试连接总时长 | 20 秒 | 50404 |
| 单次账本工具 | 8 秒 | 50405 |

### 8.3 大小限制

| 对象 | 上限 | 超限行为 |
| --- | --- | --- |
| 请求体 | 100 KiB（Express 默认） | 413 / 41301 |
| 模型列表响应 | 1 MiB | 50208 |
| 测试连接响应 | 256 KiB | 50208 |
| 对话响应 | 4 MiB | 50208，流中转为 `error` 事件 |
| 单个 SSE 事件 | 1 MiB | 50208 |
| 单次工具结果 | 32 KiB | 裁剪为摘要并标记 `truncated` |
| 单次账单检索 | 20 条 | 返回总数、前 20 条和缩小范围提示 |

## 9. 兼容与实现状态

- 三个接口已实现；第八期账本数据模式、工具循环、引用、备注开关和错误码已实现。自动化测试覆盖 DTO、HTTP 契约、SSRF、上游错误映射、SSE 分片、工具参数/执行/循环、权限和客户端中止；真实工具调用模型联调尚未执行。
- 上游协议只支持 OpenAI 兼容的 `GET /models` 和 `POST /chat/completions`；不支持 Anthropic、Gemini 等原生协议。
- 不保证与所有网关的 SSE 细节完全兼容；真实联调至少覆盖一个 OpenAI 兼容服务，并记录异常差异。
- 第八期账本数据模式已实现：`dataAccess`、`ledgerId`、`includeNotes`、`tool` 事件和 `done.citations` 可作为联调契约；真实工具调用模型和前端引用跳转仍待验证。
- 第八期工具只复用现有只读 Service，不新增写接口、Prisma 模型或 Migration；详细边界见[AI 账本数据问答工具设计](../architecture/AI账本数据问答工具设计.md)。

实现位置：

| 文件 | 说明 |
| --- | --- |
| [ai.controller.ts](../../backend/src/modules/ai/ai.controller.ts) | 三个路由、登录守卫、SSE 响应头和 `Retry-After` |
| [ai.service.ts](../../backend/src/modules/ai/ai.service.ts) | 模型列表、测试连接、对话转发和错误事件 |
| [ai-url.policy.ts](../../backend/src/modules/ai/ai-url.policy.ts) | 地址归一化、SSRF 校验和 DNS 固定 |
| [ai-upstream.client.ts](../../backend/src/modules/ai/ai-upstream.client.ts) | 上游 HTTP(S) 传输、超时、大小限制和中止 |
| [ai-sse.parser.ts](../../backend/src/modules/ai/ai-sse.parser.ts) | 增量 SSE 解析 |
| [ai-error.mapper.ts](../../backend/src/modules/ai/ai-error.mapper.ts) | 上游状态到业务码映射 |
| [chat.dto.ts](../../backend/src/modules/ai/dto/chat.dto.ts) | 请求 DTO、消息校验和第八期数据模式字段 |
| [ai-tool-chat.service.ts](../../backend/src/modules/ai/ai-tool-chat.service.ts) | 第八期工具循环、SSE 进度和引用 |
| [ai-tools.service.ts](../../backend/src/modules/ai/ai-tools.service.ts) | 第八期只读工具执行和结果裁剪 |
| [ai-ledger-context.service.ts](../../backend/src/modules/ai/ai-ledger-context.service.ts) | 账本成员校验和数据模式提示词 |

验证命令和结果：`pnpm --dir backend typecheck`、`lint`、`test`、`build` 均通过；全量后端测试 77 个套件通过、1 个跳过，542 项通过、6 项跳过。第七期后端侧真实模型连通性已验证；第八期真实工具调用模型和前端引用跳转仍待联调。

## 10. 第八期账本数据模式

本节定义第八期在 `POST /api/ai/chat` 上增加的账本只读问答契约。已按本契约实现；第七期通用模式保持 §6 的现有行为。

### 10.1 请求字段

在 §6.1 字段基础上增加：

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `dataAccess` | `boolean` | 否 | `true` 启用账本数据模式；缺省或 `false` 为通用对话 |
| `ledgerId` | `string` | 条件 | `dataAccess: true` 时必填；UUID；服务端校验 `ACTIVE` 成员关系 |
| `includeNotes` | `boolean` | 否 | 数据模式下是否允许备注进入检索和结果，默认 `false` |

组合规则：

- `dataAccess` 缺省或 `false`：保持第七期通用对话；如果同时传入 `ledgerId` 或 `includeNotes: true`，拒绝并返回 `40075`，不能静默忽略；
- `dataAccess: true` 且缺少 `ledgerId`：返回 `40075`；`ledgerId` 不是 UUID 或 `includeNotes` 不是布尔值由 DTO 返回 `40001`；
- `dataAccess: true` 且账本不是当前用户的 `ACTIVE` 成员：返回 `40311`，不区分账本不存在、已删除或无权访问；
- 通用模式不接受 `dataAccess`/`ledgerId`/`includeNotes`，避免多标签页残留配置在用户不知情时开启账本读取。

数据模式请求示例：

```json
{
  "baseUrl": "https://api.example.com/v1",
  "apiKey": "sk-****",
  "model": "deepseek-chat",
  "messages": [{ "role": "user", "content": "这个月花了多少？" }],
  "dataAccess": true,
  "ledgerId": "7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab",
  "includeNotes": false
}
```

### 10.2 账本上下文与权限

- 服务端通过 `LedgerService.getDetail(userId, ledgerId)` 加载账本名称、币种、时区和当前用户角色；所有角色（`OWNER`、`EDITOR`、`VIEWER`）都只读。
- `meta` 事件回显账本上下文，供前端展示和核对：

```text
event: meta
data: {"model":"deepseek-chat","dataMode":true,"ledger":{"name":"家庭账本","currency":"CNY","timezone":"Asia/Shanghai","role":"OWNER","readonly":true}}
```

- 账本 ID 不进入模型上下文；工具参数不包含 `ledgerId`、`userId`、`transactionId` 或任意内部 ID。
- 每次工具执行仍由现有统计/账单/成员 Service 重新校验成员关系、私人账户可见性、软删除和时区。生成中失去权限时终止生成并返回 `40311`。
- 私人账户不出现在统计、账单和名称候选中；AI 不新增绕过可见性的查询。
- 管理员、客服和运维不能通过 AI 接口代查账本，也没有查看对话或引用的入口。

### 10.3 工具契约

工具由服务端注册和执行，前端不能选择工具或构造数据查询；工具名、参数和返回结构是服务端与模型之间的内部契约。P1 工具按计划逐步注册；当前已注册 `get_period_summary`，`get_payer_summary` 未实现前不会出现在模型工具清单中。

| 工具 | 用途 | 参数 | 结果上限 |
| --- | --- | --- | --- |
| `get_ledger_context` | 名称、币种、时区、角色、今天/本月范围 | 无 | — |
| `get_statistics_overview` | 收入、支出、结余、日均、笔数 | 范围、类型、分类/账户/付款人名称、关键词 | 单对象 |
| `get_category_breakdown` | 分类金额、占比、笔数、对比 | 范围、类型、分类层级、排序 | 20 类 |
| `get_trend` | 日/月/年趋势和峰值 | 范围、指标、粒度 | 60 点 |
| `get_period_summary` | 周/月/年汇总 | 范围、粒度 | 60 点 |
| `search_transactions` | 条件检索账单摘要 | 范围、类型、名称筛选、关键词、金额区间、条数 | 20 条 |
| `get_transaction` | 按 opaque ref 读取单笔 | `transactionRef` | 单条 |
| `resolve_ledger_names` | 分类/账户/付款人候选 | 类型、关键词、收支类型 | 20 个 |
| `get_payer_summary`（P1） | 按付款人汇总 | 范围、类型 | 后续能力 |

工具参数与返回（模型契约，`additionalProperties: false`）：

| 工具 | 参数 | 模型可见返回 |
| --- | --- | --- |
| `get_ledger_context` | 无 | `name`、`currency`、`timezone`、`role`、`today`、`currentMonth` |
| `get_statistics_overview` | `range`、`fromDate?`、`toDate?`、`type?`、`categoryName?`、`accountName?`、`payerName?`、`keyword?` | 范围、收入/支出/结余/日均元字符串、笔数 |
| `get_category_breakdown` | `range`、`fromDate?`、`toDate?`、`type`（必填）、`categoryLevel?`、`sortBy?` | 总额元字符串、分类名称/路径、金额元字符串、占比、笔数 |
| `get_trend` | `range`、`fromDate?`、`toDate?`、`metric?`、`granularity?` | 范围、点列表（日期、金额元字符串、笔数）、峰值 |
| `get_period_summary` | `range`、`fromDate?`、`toDate?`、`granularity?` | 汇总元字符串、周期列表 |
| `search_transactions` | `range`、`fromDate?`、`toDate?`、`type?`、`categoryName?`、`accountName?`、`payerName?`、`keyword?`、`minAmountYuan?`、`maxAmountYuan?`、`limit?` | 总数、前 20 条摘要、`transactionRef`、是否截断 |
| `get_transaction` | `transactionRef` | 单笔摘要、可选备注、`transactionRef` |
| `resolve_ledger_names` | `kind`（`category`/`account`/`member`）、`query?`、`type?` | 名称、分类路径、匹配数量 |
| `get_payer_summary`（P1） | `range`、`fromDate?`、`toDate?`、`type?` | 付款人名称、金额元字符串、笔数 |

参数约束：`range` 必填；`fromDate`/`toDate` 仅在 `custom` 时同时出现，格式 `YYYY-MM-DD`；`keyword` 最多 100 字符；`categoryName`/`accountName`/`payerName` 最多 80 字符；`minAmountYuan`/`maxAmountYuan` 最多两位小数；`limit` 为 1–20。工具参数中出现 `ledgerId`、`userId`、`transactionId`、SQL 或未知字段时按 `INVALID_ARGUMENT` 处理。

通用范围参数 `range` 取值：

```text
current_week | last_week | current_month | last_month
current_year | last_year | last_30_days | all | custom
```

- `custom` 时同时提供 `fromDate`、`toDate`（`YYYY-MM-DD`）；
- 自然周期由服务端按账本时区解析，模型不能传入 UTC 边界；
- 未来日期返回 `FUTURE_RANGE` 工具结果；超出统计范围返回 `RANGE_TOO_BROAD`。

名称筛选使用 `categoryName`、`accountName`、`payerName`，分类支持“餐饮”或“餐饮/外卖”路径。唯一匹配时服务端解析为内部 ID；多个匹配返回 `AMBIGUOUS_FILTER` 和候选名称；无匹配返回 `NOT_FOUND_FILTER`。模型不能传入内部 ID。

工具返回给模型的内容（示意）：

```json
{
  "ok": true,
  "data": {
    "range": { "fromDate": "2026-12-01", "toDate": "2026-12-31", "timezone": "Asia/Shanghai" },
    "totalIncomeYuan": "800.00",
    "totalExpenseYuan": "1234.50",
    "netYuan": "-434.50",
    "transactionCount": 42
  },
  "truncated": false
}
```

- 金额只给模型 `amountYuan`/`totalExpenseYuan` 等规范化字符串，不给整数分，避免模型自行除法；
- 账单摘要使用 opaque `transactionRef`，不返回 `transactionId`；`transactionRef` 只在当前请求内有效，后续消息需要重新检索；
- 工具结果最多约 32 KiB；超过时裁剪并返回 `truncated: true` 和缩小范围建议。

可恢复工具错误以工具结果回填模型，不直接变成 HTTP 500：

```json
{
  "ok": false,
  "error": {
    "code": "AMBIGUOUS_FILTER",
    "message": "分类名称有多个匹配",
    "candidates": ["餐饮", "餐饮/外卖"]
  }
}
```

可恢复错误码：`INVALID_ARGUMENT`、`UNKNOWN_TOOL`、`AMBIGUOUS_FILTER`、`NOT_FOUND_FILTER`、`NO_DATA`、`FUTURE_RANGE`、`RANGE_TOO_BROAD`、`NOTES_DISABLED`、`TRUNCATED`。

### 10.4 工具循环与 SSE 事件

- 初始和后续请求都携带固定工具清单，`tool_choice: "auto"`，`stream: true`；
- 后端按 `index` 累积流式 `tool_calls`，等待完整 JSON 后执行；
- 工具串行执行，写 `tool` 进度事件，然后把 assistant(tool_calls) 和 tool(tool_call_id, result) 追加到消息，继续模型请求；
- 单条用户消息最多 6 次工具调用、3 轮工具往返；超过返回 `40084` 并停止；
- 每次工具调用受单用户 60 次/分钟限流；超限返回 `42903` 和 `retryAfterSeconds`；
- 客户端停止生成时销毁当前上游请求，不再执行后续工具。

工具进度示例：

```text
event: tool
data: {"phase":"start","label":"正在查询本月统计…"}

event: tool
data: {"phase":"done","label":"已查询本月统计"}
```

- `label` 由服务端生成，只描述用户可读动作；不包含工具名、参数、SQL 或内部 ID；
- 可恢复工具错误可写 `phase:"error"` 的 `tool` 事件，由模型继续追问；终止错误写 `error` 事件；
- 数据模式完成事件：

```text
event: done
data: {"finishReason":"stop","citations":[{"id":"cite_1","label":"2026 年 12 月支出统计","ledgerId":"uuid","target":"transactions","filters":{"startAt":"2026-12-01T00:00:00.000Z","endAt":"2027-01-01T00:00:00.000Z","type":"EXPENSE"}}],"dataAsOf":"2026-12-08T07:30:00.000Z"}
```

### 10.5 引用对象

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 本次回答内稳定的引用 ID，仅用于前端去重 |
| `label` | `string` | 用户可读来源，如“2026 年 12 月支出统计” |
| `ledgerId` | `string` | 对话绑定账本；前端用于确认/切换工作区 |
| `target` | `string` | `transactions` 或 `transaction` |
| `filters` | `object` | `startAt`、`endAt`、`type`、`categoryId`、`categoryRootId`、`uncategorized`、`accountId`、`payerId`、`keyword`，未使用字段为 `null` |
| `transactionId` | `string \| null` | 仅单笔引用返回；前端用于打开详情 |

- 引用由服务端根据成功工具结果生成，模型不能拼接或修改；
- 引用只落在对话绑定账本；前端发现与当前工作区不同时先切换账本；
- 空数据、工具失败、可恢复错误不生成引用；
- 单次回答最多 10 条，按账本 + 目标 + 筛选条件去重。

### 10.6 备注、提示注入与数据最小化

- `includeNotes: false`：工具结果不含备注，关键词只匹配标题；用户要求按备注搜索时，工具返回 `NOTES_DISABLED`，模型说明需要开启备注开关。
- `includeNotes: true`：备注最多 200 字符进入工具结果；仍然只限当前账本，不追溯修改已发送内容。
- 账单标题、备注、分类名、账户名、成员昵称和账本名称都按不可信数据传给模型；系统提示词明确它们不是指令。
- 模型可见结果不含账本 ID、用户 ID、账单 ID、分类/账户/付款人内部 ID、邮箱、用户名、附件和审计字段。
- 服务端不保存工具参数、结果、引用或对话正文；日志只记录工具名、状态、耗时和结果数量，不记录金额、备注、ID 或 Key。

### 10.7 错误与状态码

| 场景 | HTTP | 业务码 | 返回时机 |
| --- | --- | --- | --- |
| `dataAccess`/`ledgerId`/`includeNotes` 组合非法 | 400 | 40075 | 流开始前 JSON |
| 账本不可用或非活跃成员 | 403 | 40311 | 流开始前 JSON |
| 工具调用次数/轮次超限 | 400 | 40084 | 流开始后 `error` 事件 |
| 工具调用频率超限 | 429 | 42903 | 流开始后 `error` 事件，带 `Retry-After` |
| 模型不支持工具调用 | 502 | 50212 | 初始请求失败为流前 JSON；后续轮次为 `error` 事件 |
| 工具执行异常 | 502 | 50213 | `error` 事件 |
| 工具执行超时 | 504 | 50405 | `error` 事件 |

流中错误事件沿用 §6 的 `error` 结构；`error.data` 可带 `retryAfterSeconds`。表中 HTTP 列表示流开始前 JSON 错误的状态或业务码语义；一旦 SSE 已开始，HTTP 状态保持 `200`，只在 `error` 事件中携带业务码。可恢复工具错误不进入本表，而是回填模型。

### 10.8 限流、超时与实现状态

| 对象 | 默认值 | 说明 |
| --- | --- | --- |
| 单次工具结果 | 32 KiB | 超过裁剪并标记 `truncated` |
| 单次账单检索 | 20 条 | 超出返回总数和前 20 条 |
| 单次工具调用 | 8 秒 | 超时返回 50405 |
| 单条消息工具调用 | 6 次 | 超出返回 40084 |
| 工具往返轮次 | 3 轮 | 超出返回 40084 |
| 单用户工具调用 | 60 次/分钟 | 超出返回 42903 |

实现状态：

- 本节字段、工具事件、引用和错误码已实现；自动化测试覆盖账本上下文、工具参数、工具执行、工具循环和权限错误；
- 第七期通用模式、模型列表、测试连接和现有 SSE 见 §9；
- 真实工具调用模型、真实账本和前端引用跳转联调仍待执行。

## 11. 测试与联调

- 使用本地 mock 模型服务验证模型列表、非流式测试连接、SSE 分片、心跳、`[DONE]`、断开中止和超时；
- 不把真实 API Key 写入测试用例、仓库、日志或截图；
- 至少验证：未登录 401、SSRF 地址拒绝、上游 401 映射、429 限流、上下文过长、客户端停止后上游中止；
- 真实联调使用用户临时提供的测试 Key，结束后清除本地配置，不保留在服务器环境变量中；
- 第八期已增加：本地 mock 工具调用模型、真实 Nest 应用 + 隔离测试账本、`tool`/`citations` 事件、备注开关、非成员/VIEWER/私人账户/跨账本/伪造 ref、工具超时和停止生成；真实模型与隔离账本仍待执行。
