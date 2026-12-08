---
name: commenting-convention
description: Use when adding or refactoring NestJS, Prisma, Next.js, React, Zustand, Axios, or synchronization code in this repository and the design intent is not obvious from the code.
---

# 记账项目注释规范

- 注释解释 Why，不复述代码正在做什么。重点说明权限边界、金额精度、幂等、并发、离线同步或缓存一致性等容易被误改的原因。
- DTO、公共类型、复杂 Service 方法、拦截器、Middleware、Service Worker 和同步队列应有简洁的中文 JSDoc 或行前说明。
- 事件驱动代码需要说明事件来源、载荷契约、处理顺序和失败行为。
- 不要求为简单赋值、明显的 JSX 结构或标准框架样板增加注释。
- 代码注释、JSDoc、Swagger 描述和用户可见文案使用中文；第三方 API 名称、协议名和字段名可保留英文。
- 不留下 `TODO`、`待实现` 或无法运行的 placeholder。确实未纳入当前范围的能力应写入需求或技术文档，而不是伪造实现。
## 函数与定义注释

- 导出的函数、React 组件、Hook、Zustand store action、公共类型和接口必须有中文 JSDoc，说明用途、调用场景或边界；参数和返回值只在语义不明显时补充。
- 有业务含义的组件内部函数（校验、提交、生成、清理、同步、持久化）要在函数前说明它负责什么，以及失败或异常时如何表现。
- 关键步骤用行前注释解释原因或约束，例如权限判断、金额与字符上限、幂等与并发、缓存失效、SSE 分帧与中止、Key 等敏感字段的处理、IndexedDB 升级与清理范围。
- 简单赋值、显而易见的 JSX 和标准框架样板不加注释，避免注释与代码重复；新增或重构代码时默认补齐上述注释，而不是等审查时再补。
- 注释随代码同步修改；过时或与实现矛盾的注释按缺陷处理。
