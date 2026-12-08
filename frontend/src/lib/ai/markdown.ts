/**
 * 受限 Markdown 解析。
 *
 * 只支持需求允许的子集：标题、有序/无序列表、粗体、行内代码、代码块、引用和链接。
 * 输出是结构化 AST，不含 HTML 字符串；渲染层用 React 文本节点输出，天然转义原始 HTML。
 * 图片语法不生成图片节点，统一降级为链接，避免自动发起远程请求。
 */

/**
 * 行内节点。
 * 只包含文本、粗体、行内代码和 http(s) 链接；图片语法在解析阶段就降级为链接，不生成图片节点。
 */
export type MarkdownInline =
  | { type: 'text'; value: string }
  | { type: 'strong'; value: MarkdownInline[] }
  | { type: 'code'; value: string }
  | { type: 'link'; href: string; label: string };

/**
 * 块级节点。
 * 只覆盖需求允许的标题、段落、列表、引用和代码块，渲染层按类型输出 React 节点。
 */
export type MarkdownBlock =
  | { type: 'heading'; level: number; inlines: MarkdownInline[] }
  | { type: 'paragraph'; inlines: MarkdownInline[] }
  | { type: 'list'; ordered: boolean; items: MarkdownInline[][] }
  | { type: 'quote'; inlines: MarkdownInline[] }
  | { type: 'code'; language: string | null; code: string };

// 允许 URL 中出现一层成对括号（例如 javascript:alert(1)），避免把尾部 `)` 遗漏成正文。
const LINK_PATTERN = /^!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/;
const ORDERED_LIST_PATTERN = /^\s*\d{1,9}[.)]\s+(.*)$/;
const UNORDERED_LIST_PATTERN = /^\s*[-*+]\s+(.*)$/;

/** 链接只允许 http/https；`javascript:`、`data:` 等一律降级为纯文本。 */
/**
 * 链接白名单：只允许 http/https。
 * `javascript:`、`data:` 和相对地址一律降级为纯文本，避免点击执行脚本。
 */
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

/**
 * 解析行内语法，优先级为代码 > 链接/图片 > 粗体。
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

    if (rest.startsWith('**')) {
      const end = rest.indexOf('**', 2);
      if (end > 0) {
        const inner = rest.slice(2, end);
        if (inner.length > 0) {
          nodes.push({ type: 'strong', value: parseMarkdownInline(inner) });
          index += end + 2;
          continue;
        }
      }
      pushText(nodes, '**');
      index += 2;
      continue;
    }

    const nextSpecial = rest.slice(1).search(/[`[!*]/);
    if (nextSpecial === -1) {
      pushText(nodes, rest);
      break;
    }
    pushText(nodes, rest.slice(0, nextSpecial + 1));
    index += nextSpecial + 1;
  }

  return nodes;
}

/**
 * 判断一行是否开始/结束代码围栏；围栏语言标识不参与安全判断。
 */
function isFenceStart(line: string): boolean {
  return line.trimStart().startsWith('```');
}

/**
 * 读取代码块语言标识；空标识返回 null，渲染层只用于展示，不做语法高亮。
 */
function fenceLanguage(line: string): string | null {
  const trimmed = line.trimStart();
  const language = trimmed.slice(3).trim();
  return language.length > 0 ? language : null;
}

/**
 * 把受限 Markdown 切成块级 AST。
 * 按行扫描：代码围栏、标题、引用、列表优先，其余合并为段落；未闭合代码块按到文末处理。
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

    // 只按同一类型连续收集列表项；嵌套列表在本期扁平化，避免层级过深撑破气泡。
    const ordered = ORDERED_LIST_PATTERN.test(line);
    const unordered = UNORDERED_LIST_PATTERN.test(line);
    if (ordered || unordered) {
      const items: MarkdownInline[][] = [];
      while (index < lines.length) {
        const current = lines[index] ?? '';
        const match = ordered
          ? ORDERED_LIST_PATTERN.exec(current)
          : UNORDERED_LIST_PATTERN.exec(current);
        if (!match) break;
        items.push(parseMarkdownInline((match[1] ?? '').trim()));
        index += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? '';
      if (
        current.trim().length === 0 ||
        isFenceStart(current) ||
        /^(#{1,6})\s+/.test(current) ||
        /^\s*>\s?/.test(current) ||
        ORDERED_LIST_PATTERN.test(current) ||
        UNORDERED_LIST_PATTERN.test(current)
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
