---
name: commit-convention
description: Use when preparing a Git commit for changes in this repository, especially when the diff spans backend, frontend, Docker, database, or documentation files.
---

# 记账项目提交规范

本规范以 [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)、[Angular 提交指南](https://github.com/angular/angular/blob/main/contributing-docs/commit-message-guidelines.md) 和 [Chris Beams 七条规则](https://cbea.ms/git-commit/) 为基线，并结合本仓库的中文交付习惯。

核心原则：**标题说明做了什么，正文说明为什么做、改变了什么行为、有什么影响和风险。** diff 已经能展示“改了哪些行”，提交信息不要退化成文件清单。

## 标题

```text
<type>(<scope>): <简洁的中文标题>
```

- `type`：`feat`、`fix`、`docs`、`refactor`、`test`、`chore`、`perf`、`style`、`build`、`ci`。
- `scope`：受影响的能力或应用，例如 `frontend`、`backend`、`api`、`ai`、`deploy`、`phase-7`。
- 标题使用祈使语气（“新增 / 修复 / 调整 / 补充”），不加句号，建议不超过 50 个字符、最长不超过 72。
- 标题和正文之间必须空一行。
- 一个提交只表达一个逻辑变更；跨模块但服务同一目标的改动可以合并，相互独立的主题拆开提交。

## 正文（默认必填）

行为、接口、数据、部署、配置或用户可见文案发生变化时，必须写正文。正文按“背景 → 改动与影响 → 兼容与风险 → 验证”组织：

```text
<type>(<scope>): <summary>

背景：<为什么要改；改之前的问题或约束。>

改动与影响：
- <模块或能力>：<从什么变成什么；用户、接口、数据或部署上的影响。>
- <模块或能力>：<……>

兼容与风险：<破坏性变更、迁移要求、回滚方式；没有则写“无”。>
验证：<实际执行的命令与结果；未执行时写明原因。>
Refs: <需求/文档/issue 链接，可选>
```

要求：

- 正文用中文，写“行为变化”而不是逐文件复述 diff；文件路径只在帮助定位关键实现时出现。
- 多处改动按能力分组，例如“设置页 / 对话页 / 存储 / 部署”，而不是按目录罗列。
- 说明改前与改后的差异，以及用户、接口、权限、金额、并发、缓存、兼容性等实际影响。
- 新增或修改测试时写明覆盖了哪些分支；没有测试时说明原因和遗留风险。
- 禁止写没有发生的修改、猜测的验证结果或模板占位符；提交前必须对照 `git diff --cached` 核对。
- 纯拼写、注释、无行为影响的文案可以只写单行标题；但至少确认 `git diff --cached --check`。

## Footer

按需追加在正文之后，与正文空一行：

- `BREAKING CHANGE: <不兼容变更摘要>`：破坏接口、数据格式、配置或部署方式时使用；下一段写迁移方式。也可在标题的 type/scope 后加 `!`。
- `Refs: #123` / `Closes: #123` / `Fixes: #123`：关联需求、issue 或 PR。
- `Co-authored-by: Name <email>`：仅当确有共同作者时添加。

## 示例

```text
fix(frontend): 修复线上头像缩略图不显示

背景：列表头像使用 thumbnail，详情使用 original。线上历史头像的缩略图对象缺失时，
后端返回错误，前端直接回退首字，用户不点开详情就看不到头像。

改动与影响：
- Avatar：thumbnail 请求或解码失败时自动降级请求 original 并写回缓存，原图也失败才回退首字；
  按“目标用户 + 头像版本”记忆降级，换头像后自动失效。
- 接口：不改后端契约；首屏可能多一次 original 请求，命中原图缓存后不再重复。

兼容与风险：无破坏性变更；后端仍应补 thumbnail → original 兜底并回填历史缩略图。
验证：pnpm typecheck、pnpm test、pnpm lint、pnpm build 通过；真机/线上头像待验收。
```

反例（不要这样写）：

```text
fix: 改了一些东西

- 修改 Avatar.tsx
- 修改 storage.ts
- 修改测试
```

问题：没有说明问题、行为变化、影响和验证，等同于把 diff 再抄一遍。

## 提交前检查

1. `git status --short --branch` 确认分支和范围。
2. 逐项检查 `git diff --cached --name-status`、`--stat` 和 `--check`，确认没有密钥、环境文件、构建产物或他人改动。
3. 对照暂存 diff 写正文，确保每条描述都能在 diff 中找到依据。
4. 多行提交使用 `git commit -F <文件>`，避免多个 `-m` 拼接导致段落和 footer 丢失。
5. 提交后核对 `git log -1 --stat` 与提交信息是否一致。
