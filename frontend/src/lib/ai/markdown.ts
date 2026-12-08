/**
 * 受限 Markdown 解析。
 *
 * 覆盖 AI 对话常见的展示型语法：标题、段落、有序/无序/嵌套列表、任务列表、
 * 引用、代码块、表格、分隔线、粗体、删除线、行内代码和 http(s) 链接。
 * 输出结构化 AST，不含 HTML 字符串；渲染层用 React 文本节点输出，天然转义原始 HTML。
 * 图片语法仍降级为链接，视频/音频不内嵌，避免自动发起第三方请求。
 */

export type MarkdownTableAlign = 'left' | 'center' | 'right' | null;

/**
 * 行内节点。
 * 只包含文本、粗体、删除线、行内代码和 http(s) 链接；图片语法在解析阶段降级为链接。
 */
export type MarkdownInline =
  | { type: 'text'; value: string }
  | { type: 'strong'; value: MarkdownInline[] }
  | { type: 'strike'; value: MarkdownInline[] }
  | { type: 'code'; value: string }
  | { type: 'link'; href: string; label: string };

/** 列表项：checked 为 null 表示普通列表项，true/false 表示任务列表状态。 */
export interface MarkdownListItem {
  inlines: MarkdownInline[];
  checked: boolean | null;
  children: MarkdownBlock[];
}

/**
 * 块级节点。
 * 表格、任务列表和嵌套列表都是模型回答里高频出现的内容；
 * 表单、图片、视频等交互/媒体内容不在 Markdown 渲染层实现。
 */
export type MarkdownBlock =
  | { type: 'heading'; level: number; inlines: MarkdownInline[] }
  | { type: 'paragraph'; inlines: MarkdownInline[] }
  | { type: 'list'; ordered: boolean; items: MarkdownListItem[] }
  | { type: 'quote'; inlines: MarkdownInline[] }
  | { type: 'code'; language: string | null; code: string }
  | {
      type: 'table';
      headers: MarkdownInline[][];
      aligns: MarkdownTableAlign[];
      rows: MarkdownInline[][][];
    }
  | { type: 'divider' };

// 允许 URL 中出现一层成对括号（例如 javascript:alert(1)），避免把尾部 `)` 遗漏成正文。
const LINK_PATTERN = /^!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/;
const AUTOLINK_PATTERN = /^https?:\/\/[^\s<>()]+/;
const LIST_ITEM_PATTERN = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK_PATTERN = /^\[([ xX])\]\s+(.*)$/;
const TABLE_SEPARATOR_CELL = /^:?-{1,}:?$/;

/** 链接白名单：只允许 http/https；`javascript:`、`data:` 和相对地址一律降级为纯文本。 */
export function isSafeMarkdownHref(href: string): boolean {
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * 追加文本节点；相邻文本合并成一个节点，减少渲染层级。
 */
function pushText(nodes: MarkdownInline[], value: string): void {
  if (value.length === 0) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text') {
    last.value += value;
    return;
  }
  nodes.push({ type: 'text', value });
}

/** 去掉裸链接末尾的句读，避免把句号、逗号吞进 href。 */
function trimAutolink(value: string): string {
  return value.replace(/[.,;:!?，。；：！？、]+$/, '');
}

/**
 * 解析行内语法，优先级为代码 > 链接/图片 > 粗体/删除线 > 裸链接。
 * 未闭合的标记保持字面量，不能吞掉后续正文。
 */
export function parseMarkdownInline(input: string): MarkdownInline[] {
  const nodes: MarkdownInline[] = [];
  let index = 0;

  while (index < input.length) {
    const rest = input.slice(index);

    if (rest.startsWith('`')) {
      const end = rest.indexOf('`', 1);
      if (end > 0) {
        nodes.push({ type: 'code', value: rest.slice(1, end) });
        index += end + 1;
        continue;
      }
      pushText(nodes, '`');
      index += 1;
      continue;
    }

    if (rest.startsWith('[') || rest.startsWith('![')) {
      const match = LINK_PATTERN.exec(rest);
      if (match) {
        const isImage = rest.startsWith('![');
        const label = match[1] ?? '';
        const href = match[2] ?? '';
        const displayLabel = isImage ? (label.length > 0 ? `图片：${label}` : '查看图片') : label;
        if (isSafeMarkdownHref(href)) {
          nodes.push({ type: 'link', href, label: displayLabel });
        } else {
          pushText(nodes, displayLabel.length > 0 ? displayLabel : href);
        }
        index += match[0].length;
        continue;
      }
    }

    if (rest.startsWith('**') || rest.startsWith('~~')) {
      const marker = rest.slice(0, 2);
      const end = rest.indexOf(marker, 2);
      if (end > 0) {
        const inner = rest.slice(2, end);
        if (inner.length > 0) {
          nodes.push({
            type: marker === '**' ? 'strong' : 'strike',
            value: parseMarkdownInline(inner),
          });
          index += end + 2;
          continue;
        }
      }
      pushText(nodes, marker);
      index += 2;
      continue;
    }

    // 裸链接（http/https）：模型经常直接输出 URL，不写 Markdown 链接语法。
    if (/^https?:\/\//.test(rest)) {
      const raw = AUTOLINK_PATTERN.exec(rest)?.[0] ?? '';
      const href = trimAutolink(raw);
      if (href.length > 0 && isSafeMarkdownHref(href)) {
        nodes.push({ type: 'link', href, label: href });
        index += href.length;
        continue;
      }
    }

    const specialIndex = rest.slice(1).search(/[`[!*~]/);
    const httpIndex = rest.search(/https?:\/\//);
    let nextIndex = specialIndex === -1 ? -1 : specialIndex + 1;
    if (httpIndex > 0 && (nextIndex === -1 || httpIndex < nextIndex)) nextIndex = httpIndex;
    if (nextIndex === -1) {
      pushText(nodes, rest);
      break;
    }
    pushText(nodes, rest.slice(0, nextIndex));
    index += nextIndex;
  }

  return nodes;
}

function isFenceStart(line: string): boolean {
  return line.trimStart().startsWith('```');
}

function fenceLanguage(line: string): string | null {
  const trimmed = line.trimStart();
  const language = trimmed.slice(3).trim();
  return language.length > 0 ? language : null;
}

function isDivider(line: string): boolean {
  return /^\s*([-*_])\s*(\1\s*){2,}$/.test(line);
}

/** 表格单元格按 `|` 切分；首尾管道符去掉，保留空单元格用于对齐。 */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

/** 分隔行决定对齐方式；至少一列且每格都是 `:?-+:?` 才算表格。 */
function parseTableSeparator(line: string): MarkdownTableAlign[] | null {
  if (!line.includes('-')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns: MarkdownTableAlign[] = [];
  for (const cell of cells) {
    if (!TABLE_SEPARATOR_CELL.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : null);
  }
  return aligns;
}

interface ParsedList {
  block: Extract<MarkdownBlock, { type: 'list' }>;
  nextIndex: number;
}

/**
 * 按缩进递归解析列表，支持任务列表和子列表。
 * 同一缩进为同级项，更深缩进挂到上一个列表项的 children；非列表行结束当前列表。
 */
function parseList(lines: string[], startIndex: number, indent: number, ordered: boolean): ParsedList {
  const items: MarkdownListItem[] = [];
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    const match = LIST_ITEM_PATTERN.exec(line);
    if (!match) break;

    const itemIndent = (match[1] ?? '').length;
    if (itemIndent < indent) break;
    if (itemIndent > indent) {
      if (items.length === 0) break;
      const childOrdered = /^\d/.test(match[2] ?? '');
      const child = parseList(lines, index, itemIndent, childOrdered);
      items[items.length - 1]?.children.push(child.block);
      index = child.nextIndex;
      continue;
    }

    let content = match[3] ?? '';
    const task = TASK_PATTERN.exec(content);
    const checked = task ? (task[1] ?? '').toLowerCase() === 'x' : null;
    if (task) content = task[2] ?? '';

    items.push({
      inlines: parseMarkdownInline(content.trim()),
      checked,
      children: [],
    });
    index += 1;
  }

  return { block: { type: 'list', ordered, items }, nextIndex: index };
}

/**
 * 把受限 Markdown 切成块级 AST。
 * 扫描顺序：代码围栏、标题、分隔线、表格、引用、列表，其余合并为段落。
 * 未闭合的代码块按到文末处理；流式输出中尚未出现表格分隔行时，先按段落展示。
 */
export function parseMarkdown(input: string): MarkdownBlock[] {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';

    if (line.trim().length === 0) {
      index += 1;
      continue;
    }

    // 代码围栏必须整段吃掉，内部的 #、-、> 不能被当成标题或列表。
    if (isFenceStart(line)) {
      const language = fenceLanguage(line);
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !isFenceStart(lines[index] ?? '')) {
        codeLines.push(lines[index] ?? '');
        index += 1;
      }
      // 跳过结束围栏；未闭合时按“到文末都是代码”处理。
      if (index < lines.length) index += 1;
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    // 标题最多 6 级；渲染层会再降级成 h3/h4，避免在消息气泡里出现页面级 h1。
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1]?.length ?? 1,
        inlines: parseMarkdownInline(heading[2] ?? ''),
      });
      index += 1;
      continue;
    }

    if (isDivider(line)) {
      blocks.push({ type: 'divider' });
      index += 1;
      continue;
    }

    // 表格：当前行含管道符，下一行是分隔行；流式未完成时先按段落展示。
    if (line.includes('|') && index + 1 < lines.length) {
      const aligns = parseTableSeparator(lines[index + 1] ?? '');
      if (aligns) {
        const headers = splitTableRow(line).map((cell) => parseMarkdownInline(cell));
        const rows: MarkdownInline[][][] = [];
        index += 2;
        while (index < lines.length) {
          const current = lines[index] ?? '';
          if (current.trim().length === 0 || !current.includes('|')) break;
          const cells = splitTableRow(current);
          const row: MarkdownInline[][] = [];
          for (let column = 0; column < headers.length; column += 1) {
            row.push(parseMarkdownInline(cells[column] ?? ''));
          }
          rows.push(row);
          index += 1;
        }
        blocks.push({ type: 'table', headers, aligns, rows });
        continue;
      }
    }

    // 连续引用行合并成一个块，保留引用内部的空格和换行。
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index] ?? '')) {
        quoteLines.push((lines[index] ?? '').replace(/^\s*>\s?/, ''));
        index += 1;
      }
      blocks.push({ type: 'quote', inlines: parseMarkdownInline(quoteLines.join(' ').trim()) });
      continue;
    }

    const listMatch = LIST_ITEM_PATTERN.exec(line);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[2] ?? '');
      const indent = (listMatch[1] ?? '').length;
      const parsed = parseList(lines, index, indent, ordered);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? '';
      if (
        current.trim().length === 0 ||
        isFenceStart(current) ||
        /^(#{1,6})\s+/.test(current) ||
        isDivider(current) ||
        /^\s*>\s?/.test(current) ||
        LIST_ITEM_PATTERN.test(current)
      ) {
        break;
      }
      paragraphLines.push(current.trim());
      index += 1;
    }
    blocks.push({ type: 'paragraph', inlines: parseMarkdownInline(paragraphLines.join(' ')) });
  }

  return blocks;
}
