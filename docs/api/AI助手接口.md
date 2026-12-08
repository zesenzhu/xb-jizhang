---
title: 小宝记账 AI 助手接口
type: api
status: implemented
version: 0.2
owner: 后端
updatedAt: 2026-12-07
related:
  - ./接口约定.md
  - ../迭代/第七期AI助手接入/产品需求.md
  - ../迭代/第七期AI助手接入/后端技术方案.md
  - ../architecture/AI助手转发网关设计.md
  - ../architecture/后端功能设计.md
---

# 小宝记账 AI 助手接口

## 1. 文档范围

本文档定义第七期 AI 助手的通用转发接口：模型列表、测试连接和流式对话。认证、统一响应外壳、错误码分段和日志约定以[接口约定](./接口约定.md)为准；本文档只补充 AI 转发领域的路径、字段、SSE 事件、错误映射和隐私约束。

**实现状态：已实现（2026-12-07）。** 接口路径和字段以 `AiController`、DTO、`AiService` 和测试为基线；后端侧已用一个 OpenAI 兼容服务验证模型列表和 SSE 对话，完整前后端联调仍待前端页面就绪。

## 2. 认证与安全约束

- 三个接口都要求有效用户登录态，沿用 HttpOnly Cookie `access_token` 和 `AuthGuard`；不使用账本成员权限。
- 请求使用 JSON Body 和同源 Cookie，沿用全站 `SameSite=Lax` 约束；当前全站尚未增加 CSRF Token，AI 接口与现有状态变更接口保持一致，部署侧必须保证同源和 HTTPS。
- 不接收请求体中的 `userId`、`ledgerId`，也不把任何账本数据发送给模型服务。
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
| `POST` | `/api/ai/chat` | 是 | 流式对话 | `200` | `text/event-stream` |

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
- 不发送用户 ID、账本 ID、账本名称、成员信息、设备标识或统计数据；
- 不支持温度、`max_tokens`、推理等级、图片、语音、文件或工具调用参数，未知字段会被全局 `ValidationPipe` 过滤。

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
| `meta` | `{ "model": string }` | 流开始，回显本次请求使用的模型 |
| `delta` | `{ "content": string }` | 文本增量，可多次；前端按顺序追加 |
| `done` | `{ "finishReason": string }` | 生成结束；通常为 `stop`、`length` 或其他上游值；上游未给出时按 `stop`；`content_filter` 不走 `done`，见下条 |
| `error` | `{ "code": number, "message": string, "retryAfterSeconds": number \| null, "reason": string \| null }` | 流中错误，之后连接关闭 |

约定：

- 心跳为注释行 `: ping`，前端解析时应忽略；
- 只转发文本增量，不转发 `reasoning_content`、工具调用、图片、用量和原始 OpenAI 分片结构；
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
| 42901 | 429 | 本服务限流 | `retryAfterSeconds` |
| 42902 | 429 | 模型服务限流 | `retryAfterSeconds` |
| 50201 | 502 | API Key 无效或无权限 | — |
| 50202 | 502 | 该地址不支持模型列表 | — |
| 50203 | 502 | 模型不存在或已下线 | — |
| 50204 | 502 | 模型服务拒绝了请求 | `reason`、可选 `detail` |
| 50205 | 502 | 模型服务暂时不可用 | — |
| 50206 | 502 | 上游响应格式异常 | — |
| 50207 | 502 | 模型未返回内容 | — |
| 50208 | 502 | 上游响应超过大小限制 | — |
| 50211 | 502 | 模型响应中断 | — |
| 50209 | 502 | 上游返回重定向，已拒绝 | — |
| 50210 | 502 | 无法连接模型服务 | — |
| 50301 | 503 | AI 转发暂未启用 | — |
| 50401 | 504 | 连接超时 | — |
| 50402 | 504 | 首包超时 | — |
| 50403 | 504 | 响应超时 | — |
| 50404 | 504 | 请求总时长超时 | — |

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

- 按当前登录用户和接口分别计数；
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

### 8.3 大小限制

| 对象 | 上限 | 超限行为 |
| --- | --- | --- |
| 请求体 | 100 KiB（Express 默认） | 413 / 41301 |
| 模型列表响应 | 1 MiB | 50208 |
| 测试连接响应 | 256 KiB | 50208 |
| 对话响应 | 4 MiB | 50208，流中转为 `error` 事件 |
| 单个 SSE 事件 | 1 MiB | 50208 |

## 9. 兼容与实现状态

- 三个接口已实现，自动化测试覆盖 DTO、权限守卫以外的 HTTP 契约、SSRF、上游错误映射、SSE 分片、客户端中止和限流；真实模型联调尚未执行。
- 上游协议只支持 OpenAI 兼容的 `GET /models` 和 `POST /chat/completions`；不支持 Anthropic、Gemini 等原生协议。
- 不保证与所有网关的 SSE 细节完全兼容；真实联调至少覆盖一个 OpenAI 兼容服务，并记录异常差异。
- 后续如需账本数据问答或工具调用，必须重新评审权限、数据最小化和工具执行边界，不能在本期接口上直接扩展。

实现位置：

| 文件 | 说明 |
| --- | --- |
| [ai.controller.ts](../../backend/src/modules/ai/ai.controller.ts) | 三个路由、登录守卫、SSE 响应头和 `Retry-After` |
| [ai.service.ts](../../backend/src/modules/ai/ai.service.ts) | 模型列表、测试连接、对话转发和错误事件 |
| [ai-url.policy.ts](../../backend/src/modules/ai/ai-url.policy.ts) | 地址归一化、SSRF 校验和 DNS 固定 |
| [ai-upstream.client.ts](../../backend/src/modules/ai/ai-upstream.client.ts) | 上游 HTTP(S) 传输、超时、大小限制和中止 |
| [ai-sse.parser.ts](../../backend/src/modules/ai/ai-sse.parser.ts) | 增量 SSE 解析 |
| [ai-error.mapper.ts](../../backend/src/modules/ai/ai-error.mapper.ts) | 上游状态到业务码映射 |
| [chat.dto.ts](../../backend/src/modules/ai/dto/chat.dto.ts) | 请求 DTO 与消息校验 |

验证命令和结果：`pnpm --dir backend typecheck`、`lint`、`test`、`build` 均通过；全量后端测试 72 个套件通过、1 个跳过，508 项通过、6 项跳过。后端侧真实模型连通性已验证；完整前后端联调仍待前端页面就绪。

## 10. 测试与联调

- 使用本地 mock 模型服务验证模型列表、非流式测试连接、SSE 分片、心跳、`[DONE]`、断开中止和超时；
- 不把真实 API Key 写入测试用例、仓库、日志或截图；
- 至少验证：未登录 401、SSRF 地址拒绝、上游 401 映射、429 限流、上下文过长、客户端停止后上游中止；
- 真实联调使用用户临时提供的测试 Key，结束后清除本地配置，不保留在服务器环境变量中。
