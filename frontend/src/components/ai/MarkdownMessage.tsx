'use client';

import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import {
  parseMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownTableAlign,
} from '@/lib/ai/markdown';
import { cn } from '@/lib/utils';

/**
 * 递归渲染行内节点。
 * 所有文本都作为 React 文本节点输出，链接只使用解析阶段已校验过的 http(s) 地址。
 */
function InlineNodes({ nodes }: { nodes: MarkdownInline[] }): React.JSX.Element {
  return (
    <>
      {nodes.map((node, index) => {
        switch (node.type) {
          case 'text':
            return <React.Fragment key={index}>{node.value}</React.Fragment>;
          case 'strong':
            return (
              <strong key={index} className="font-semibold">
                <InlineNodes nodes={node.value} />
              </strong>
            );
          case 'strike':
            return (
              <del key={index} className="opacity-70">
                <InlineNodes nodes={node.value} />
              </del>
            );
          case 'code':
            return (
              <code
                key={index}
                className="rounded bg-black/5 px-1 py-0.5 font-mono text-[0.85em]"
              >
                {node.value}
              </code>
            );
          case 'link':
            return (
              <a
                key={index}
                href={node.href}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-primary underline underline-offset-2"
              >
                {node.label}
              </a>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

function alignClass(align: MarkdownTableAlign): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  return 'text-left';
}

/**
 * 表格：外层横向滚动，避免窄屏把账单/预算等宽表撑破气泡。
 * 对齐方式来自 Markdown 分隔行，单元格内容仍走受限行内渲染。
 */
function TableBlock({ block }: { block: Extract<MarkdownBlock, { type: 'table' }> }): React.JSX.Element {
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="min-w-full border-collapse text-xs">
        <thead>
          <tr>
            {block.headers.map((cell, column) => (
              <th
                key={column}
                className={cn(
                  'whitespace-nowrap border border-app-border bg-app-card-subtle px-2 py-1.5 font-semibold',
                  alignClass(block.aligns[column] ?? null),
                )}
              >
                <InlineNodes nodes={cell} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, column) => (
                <td
                  key={column}
                  className={cn(
                    'border border-app-border px-2 py-1.5 align-top',
                    alignClass(block.aligns[column] ?? null),
                  )}
                >
                  <InlineNodes nodes={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 代码块：语言标签 + 复制按钮。
 * 本期不做语法高亮，避免为少数场景引入较大的高亮依赖；复制失败时不误报“已复制”。
 */
function CodeBlock({
  language,
  code,
}: {
  language: string | null;
  code: string;
}): React.JSX.Element {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1500);
    } catch {
      // 浏览器拒绝剪贴板权限时不提示成功，用户仍可手动选中复制。
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-app-border bg-black/5">
      <div className="flex items-center justify-between gap-2 border-b border-app-border/60 px-3 py-1.5 text-[11px] text-text-muted">
        <span className="truncate font-mono uppercase">{language ?? '代码'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label="复制代码"
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-app-card-subtle"
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className="max-h-80 overflow-auto p-3 font-mono text-xs">
        <code>{code}</code>
      </pre>
    </div>
  );
}

/**
 * 列表：普通列表保留原生 marker；任务列表使用只读复选框，子列表递归渲染。
 * 复选框只用于展示，不支持在消息里勾选（消息是模型输出，不是可编辑表单）。
 */
function ListBlock({ block }: { block: Extract<MarkdownBlock, { type: 'list' }> }): React.JSX.Element {
  const ListTag = block.ordered ? 'ol' : 'ul';

  return (
    <ListTag
      className={cn('space-y-1 pl-5', block.ordered ? 'list-decimal' : 'list-disc')}
    >
      {block.items.map((item, itemIndex) => (
        <li
          key={itemIndex}
          className={cn(item.checked !== null && '-ml-5 flex list-none items-start gap-2')}
        >
          {item.checked !== null && (
            <input
              type="checkbox"
              checked={item.checked}
              readOnly
              tabIndex={-1}
              aria-label={item.checked ? '已完成' : '未完成'}
              className="mt-1 size-3.5 shrink-0"
            />
          )}
          <div className="min-w-0 flex-1">
            <InlineNodes nodes={item.inlines} />
            {item.children.length > 0 && (
              <div className="mt-1 space-y-1">
                {item.children.map((child, childIndex) => (
                  <BlockNode key={childIndex} block={child} />
                ))}
              </div>
            )}
          </div>
        </li>
      ))}
    </ListTag>
  );
}

/** 块级节点分发；列表子项会递归回到这里，以支持多层嵌套。 */
function BlockNode({ block }: { block: MarkdownBlock }): React.JSX.Element | null {
  switch (block.type) {
    case 'heading': {
      const Tag = block.level <= 2 ? 'h3' : 'h4';
      return (
        <Tag className="text-sm font-semibold text-text-main">
          <InlineNodes nodes={block.inlines} />
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p className="whitespace-pre-wrap">
          <InlineNodes nodes={block.inlines} />
        </p>
      );
    case 'list':
      return <ListBlock block={block} />;
    case 'quote':
      return (
        <blockquote className="border-l-2 border-app-border pl-3 text-text-muted">
          <InlineNodes nodes={block.inlines} />
        </blockquote>
      );
    case 'code':
      return <CodeBlock language={block.language} code={block.code} />;
    case 'table':
      return <TableBlock block={block} />;
    case 'divider':
      return <hr className="border-app-border/60" />;
    default:
      return null;
  }
}

/**
 * 受限 Markdown 消息渲染。
 *
 * 支持对话常见展示语法：标题、段落、有序/无序/嵌套列表、任务列表、引用、表格、
 * 分隔线、代码块（含复制）、粗体、删除线、行内代码和链接。
 * 原始 HTML、脚本、内联事件和危险协议不会生成对应 DOM；图片/视频不自动加载，
 * 统一以链接形式展示，避免追踪与第三方请求。
 */
export function MarkdownMessage({ content }: { content: string }): React.JSX.Element {
  const blocks = React.useMemo(() => parseMarkdown(content), [content]);

  return (
    <div className="space-y-2 break-words text-sm leading-relaxed">
      {blocks.map((block, index) => (
        <BlockNode key={index} block={block} />
      ))}
    </div>
  );
}
