// Markdown 组件：脚本转义、危险链接降级、远程图片不自动加载。

import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownMessage } from '../src/components/ai/MarkdownMessage';
import { AiMessageBubble } from '../src/components/ai/AiMessageBubble';
import { AiToolProgress } from '../src/components/ai/AiToolProgress';
import { AiCitationList } from '../src/components/ai/AiCitationList';

// 标题、粗体、列表和代码块按结构渲染。
const markup = renderToStaticMarkup(
  React.createElement(MarkdownMessage, {
    content: '# 标题\n\n**加粗**\n\n- 一\n- 二\n\n```js\nconst a = 1;\n```',
  }),
);
assert.match(markup, /<h3[^>]*>标题<\/h3>/);
assert.match(markup, /<strong[^>]*>加粗<\/strong>/);
assert.match(markup, /<ul[^>]*>/);
assert.match(markup, /<pre[^>]*>/);

// 原始 HTML 必须被转义，不能生成可执行脚本节点。
const scriptMarkup = renderToStaticMarkup(
  React.createElement(MarkdownMessage, {
    content: '<script>alert(1)</script><img src=x onerror=alert(2)>',
  }),
);
assert.ok(!scriptMarkup.includes('<script>'), '脚本标签不能保留为原始 HTML');
assert.ok(!scriptMarkup.includes('<img'), '图片标签不能保留为原始 HTML');
assert.match(scriptMarkup, /&lt;script&gt;/);
assert.match(scriptMarkup, /&lt;img/);

// javascript: 链接不生成 href，只显示文本。
const unsafeMarkup = renderToStaticMarkup(
  React.createElement(MarkdownMessage, {
    content: '[点我](javascript:alert(1))',
  }),
);
assert.ok(!unsafeMarkup.includes('javascript:'), '危险协议不能出现在输出中');
assert.ok(!unsafeMarkup.includes('<a '), '非法链接不应生成锚点');

// 远程图片不生成 <img>，降级为可点击链接。
const imageMarkup = renderToStaticMarkup(
  React.createElement(MarkdownMessage, {
    content: '![猫](https://example.com/cat.png)',
  }),
);
assert.ok(!imageMarkup.includes('<img'), '远程图片不能自动加载');
assert.match(imageMarkup, /href="https:\/\/example\.com\/cat\.png"/);
assert.match(imageMarkup, /rel="noopener noreferrer"/);
assert.match(imageMarkup, /target="_blank"/);

// 表格、任务列表、分隔线和代码复制按钮按结构渲染。
const richMarkup = renderToStaticMarkup(
  React.createElement(MarkdownMessage, {
    content:
      '| 项目 | 金额 |\n| --- | ---: |\n| 早餐 | 12.50 |\n\n- [x] 已记账\n- [ ] 待补备注\n\n---\n\n```js\nconst a = 1;\n```',
  }),
);
assert.match(richMarkup, /<table[^>]*>/);
assert.match(richMarkup, /text-right/);
assert.match(richMarkup, /type="checkbox"/);
assert.match(richMarkup, /<hr[^>]*>/);
assert.match(richMarkup, /aria-label="复制代码"/);
assert.match(richMarkup, /<pre[^>]*>/);
assert.match(richMarkup, />JS</i);

// 裸链接也会生成安全锚点。
const autolinkMarkup = renderToStaticMarkup(
  React.createElement(MarkdownMessage, { content: '参考 https://example.com/a' }),
);
assert.match(autolinkMarkup, /href="https:\/\/example\.com\/a"/);

// 助手气泡底部常驻复制按钮；用户气泡只通过长按/右键操作，不渲染复制按钮。
const assistantMarkup = renderToStaticMarkup(
  React.createElement(AiMessageBubble, {
    message: {
      id: 'm-1',
      role: 'assistant',
      content: '你好',
      status: 'complete',
      model: 'deepseek-chat',
      createdAt: '2026-12-08T10:00:00.000Z',
      error: null,
      citations: null,
      toolSummary: null,
      dataAsOf: null,
      toolProgress: null,
    },
    isLast: true,
    streaming: false,
    onOpenActions: () => undefined,
    onRetry: () => undefined,
    onCitationClick: () => undefined,
  }),
);
assert.match(assistantMarkup, /aria-label="复制回答"/);
assert.match(assistantMarkup, /助手消息，长按打开操作/);

const userMarkup = renderToStaticMarkup(
  React.createElement(AiMessageBubble, {
    message: {
      id: 'm-2',
      role: 'user',
      content: '你好',
      status: 'complete',
      model: null,
      createdAt: '2026-12-08T10:00:00.000Z',
      error: null,
      citations: null,
      toolSummary: null,
      dataAsOf: null,
      toolProgress: null,
    },
    isLast: true,
    streaming: false,
    onOpenActions: () => undefined,
    onRetry: () => undefined,
    onCitationClick: () => undefined,
  }),
);
assert.match(userMarkup, /我的消息，长按打开操作/);
assert.ok(!userMarkup.includes('aria-label="复制回答"'));

// 工具进度只显示 label；引用只渲染服务端来源。
const toolMarkup = renderToStaticMarkup(
  React.createElement(AiToolProgress, {
    steps: [
      { phase: 'start', label: '正在查询本月统计…' },
      { phase: 'done', label: '已查询本月统计' },
    ],
    summary: null,
  }),
);
assert.match(toolMarkup, /已查询本月统计/);
assert.ok(!toolMarkup.includes('get_statistics_overview'));

const citationMarkup = renderToStaticMarkup(
  React.createElement(AiCitationList, {
    citations: [
      {
        id: 'cite_1',
        label: '2026 年 12 月支出统计',
        ledgerId: 'ledger-1',
        target: 'transactions',
        filters: {
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2027-01-01T00:00:00.000Z',
          type: 'EXPENSE',
          categoryId: null,
          categoryRootId: null,
          uncategorized: null,
          accountId: null,
          payerId: null,
          keyword: null,
        },
        transactionId: null,
      },
    ],
    onSelect: () => undefined,
  }),
);
assert.match(citationMarkup, /2026 年 12 月支出统计/);
assert.match(citationMarkup, /数据来源/);

console.log('ai markdown component passed');
