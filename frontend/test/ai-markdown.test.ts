// 受限 Markdown：块级/行内解析、原始 HTML 转义、危险协议与图片降级。

import assert from 'node:assert/strict';
import { parseMarkdown, parseMarkdownInline } from '../src/lib/ai/markdown';

// 标题、段落与粗体。
assert.deepEqual(parseMarkdown('# 标题\n\n**加粗**普通'), [
  { type: 'heading', level: 1, inlines: [{ type: 'text', value: '标题' }] },
  {
    type: 'paragraph',
    inlines: [
      { type: 'strong', value: [{ type: 'text', value: '加粗' }] },
      { type: 'text', value: '普通' },
    ],
  },
]);

// 无序/有序列表。
assert.deepEqual(parseMarkdown('- 早餐\n- 午餐'), [
  {
    type: 'list',
    ordered: false,
    items: [[{ type: 'text', value: '早餐' }], [{ type: 'text', value: '午餐' }]],
  },
]);
assert.deepEqual(parseMarkdown('1. 第一步\n2. 第二步'), [
  {
    type: 'list',
    ordered: true,
    items: [[{ type: 'text', value: '第一步' }], [{ type: 'text', value: '第二步' }]],
  },
]);

// 引用与代码块。
assert.deepEqual(parseMarkdown('> 引用内容'), [
  { type: 'quote', inlines: [{ type: 'text', value: '引用内容' }] },
]);
assert.deepEqual(parseMarkdown('```ts\nconst a = 1;\n```'), [
  { type: 'code', language: 'ts', code: 'const a = 1;' },
]);
assert.deepEqual(parseMarkdown('```\n未闭合'), [
  { type: 'code', language: null, code: '未闭合' },
]);

// 链接只允许 http/https；非法协议降级为纯文本。
assert.deepEqual(parseMarkdownInline('[OpenAI](https://openai.com)'), [
  { type: 'link', href: 'https://openai.com', label: 'OpenAI' },
]);
assert.deepEqual(parseMarkdownInline('[点我](javascript:alert(1))'), [
  { type: 'text', value: '点我' },
]);
assert.deepEqual(parseMarkdownInline('[相对](/user)'), [
  { type: 'text', value: '相对' },
]);

// 图片降级为链接，不产生图片节点。
assert.deepEqual(parseMarkdownInline('![猫](https://example.com/cat.png)'), [
  { type: 'link', href: 'https://example.com/cat.png', label: '图片：猫' },
]);

// 原始 HTML 只会成为文本，不会生成 HTML/脚本节点。
const script = parseMarkdown('<script>alert(1)</script>');
assert.deepEqual(script, [
  { type: 'paragraph', inlines: [{ type: 'text', value: '<script>alert(1)</script>' }] },
]);

// 行内代码里的 ** 不应被解析成粗体。
assert.deepEqual(parseMarkdownInline('`a**b**`'), [{ type: 'code', value: 'a**b**' }]);

// 粗体内可以嵌套行内代码。
assert.deepEqual(parseMarkdownInline('**a `b` c**'), [
  {
    type: 'strong',
    value: [
      { type: 'text', value: 'a ' },
      { type: 'code', value: 'b' },
      { type: 'text', value: ' c' },
    ],
  },
]);

// 未闭合的粗体保持字面量，不吞掉后续文本。
assert.deepEqual(parseMarkdownInline('**未闭合'), [{ type: 'text', value: '**未闭合' }]);

console.log('ai markdown parser passed');
