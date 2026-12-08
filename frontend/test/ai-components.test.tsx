// Markdown 组件：脚本转义、危险链接降级、远程图片不自动加载。

import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownMessage } from '../src/components/ai/MarkdownMessage';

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

console.log('ai markdown component passed');
