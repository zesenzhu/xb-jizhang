'use client';

import * as React from 'react';
import { parseMarkdown, type MarkdownInline } from '@/lib/ai/markdown';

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

/**
 * 受限 Markdown 消息渲染。
 *
 * 只渲染解析器产出的 AST；原始 HTML、脚本、内联事件和危险协议在执行前已被降级为文本，
 * 远程图片也不会生成 <img>，统一以链接形式展示。
 */
export function MarkdownMessage({ content }: { content: string }): React.JSX.Element {
  const blocks = React.useMemo(() => parseMarkdown(content), [content]);

  return (
    <div className="space-y-2 break-words text-sm leading-relaxed">
      {blocks.map((block, index) => {
        // 按块类型输出语义标签；标题降级为 h3/h4，避免消息气泡里出现页面级标题。
        switch (block.type) {
          case 'heading': {
            const Tag = block.level <= 2 ? 'h3' : 'h4';
            return (
              <Tag key={index} className="text-sm font-semibold text-text-main">
                <InlineNodes nodes={block.inlines} />
              </Tag>
            );
          }
          case 'paragraph':
            return (
              <p key={index} className="whitespace-pre-wrap">
                <InlineNodes nodes={block.inlines} />
              </p>
            );
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul';
            return (
              <ListTag
                key={index}
                className={
                  block.ordered
                    ? 'list-decimal space-y-1 pl-5'
                    : 'list-disc space-y-1 pl-5'
                }
              >
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    <InlineNodes nodes={item} />
                  </li>
                ))}
              </ListTag>
            );
          }
          case 'quote':
            return (
              <blockquote
                key={index}
                className="border-l-2 border-app-border pl-3 text-text-muted"
              >
                <InlineNodes nodes={block.inlines} />
              </blockquote>
            );
          case 'code':
            return (
              <pre
                key={index}
                className="overflow-x-auto rounded-xl bg-black/5 p-3 font-mono text-xs"
              >
                <code>{block.code}</code>
              </pre>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
