// 受限 Markdown：块级/行内解析、表格与任务列表、原始 HTML 转义、危险协议与图片降级。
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

// 无序/有序列表：列表项带任务状态和子列表字段。
assert.deepEqual(parseMarkdown('- 早餐\n- 午餐'), [
  {
    type: 'list',
    ordered: false,
    items: [
      { inlines: [{ type: 'text', value: '早餐' }], checked: null, children: [] },
      { inlines: [{ type: 'text', value: '午餐' }], checked: null, children: [] },
    ],
  },
]);
assert.deepEqual(parseMarkdown('1. 第一步\n2. 第二步'), [
  {
    type: 'list',
    ordered: true,
    items: [
      { inlines: [{ type: 'text', value: '第一步' }], checked: null, children: [] },
      { inlines: [{ type: 'text', value: '第二步' }], checked: null, children: [] },
    ],
  },
]);

// 嵌套列表：更深缩进挂到上一个列表项下。
assert.deepEqual(parseMarkdown('- 父项\n  - 子项'), [
  {
    type: 'list',
    ordered: false,
    items: [
      {
        inlines: [{ type: 'text', value: '父项' }],
        checked: null,
        children: [
          {
            type: 'list',
            ordered: false,
            items: [{ inlines: [{ type: 'text', value: '子项' }], checked: null, children: [] }],
          },
        ],
      },
    ],
  },
]);

// 任务列表：识别 [x]/[ ]，正文去掉标记。
assert.deepEqual(parseMarkdown('- [x] 已完成\n- [ ] 未完成'), [
  {
    type: 'list',
    ordered: false,
    items: [
      { inlines: [{ type: 'text', value: '已完成' }], checked: true, children: [] },
      { inlines: [{ type: 'text', value: '未完成' }], checked: false, children: [] },
    ],
  },
]);

// 表格：分隔行决定对齐，空单元格保留。
assert.deepEqual(
  parseMarkdown('| 项目 | 金额 | 备注 |\n| --- | ---: | :---: |\n| 早餐 | 12.50 |  |'),
  [
    {
      type: 'table',
      headers: [
        [{ type: 'text', value: '项目' }],
        [{ type: 'text', value: '金额' }],
        [{ type: 'text', value: '备注' }],
      ],
      aligns: [null, 'right', 'center'],
      rows: [
        [
          [{ type: 'text', value: '早餐' }],
          [{ type: 'text', value: '12.50' }],
          [],
        ],
      ],
    },
  ],
);

// 流式输出尚未出现分隔行时，表格按普通段落展示，不能崩溃。
assert.deepEqual(parseMarkdown('| 项目 | 金额 |'), [
  { type: 'paragraph', inlines: [{ type: 'text', value: '| 项目 | 金额 |' }] },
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

// 分隔线。
assert.deepEqual(parseMarkdown('---'), [{ type: 'divider' }]);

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

// 删除线与裸链接；句末标点不进入 href。
assert.deepEqual(parseMarkdownInline('~~旧价格~~'), [
  { type: 'strike', value: [{ type: 'text', value: '旧价格' }] },
]);
assert.deepEqual(parseMarkdownInline('访问 https://example.com/a。'), [
  { type: 'text', value: '访问 ' },
  { type: 'link', href: 'https://example.com/a', label: 'https://example.com/a' },
  { type: 'text', value: '。' },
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
