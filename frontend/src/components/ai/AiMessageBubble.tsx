'use client';

import * as React from 'react';
import { Check, Copy, Loader2, RotateCcw } from 'lucide-react';
import { AiCitationList } from '@/components/ai/AiCitationList';
import { AiToolProgress } from '@/components/ai/AiToolProgress';
import { MarkdownMessage } from '@/components/ai/MarkdownMessage';
import { copyText } from '@/lib/clipboard';
import type { ChatMessage } from '@/lib/ai/chat-message';
import type { AiCitation } from '@/lib/api/ai-types';
import type { PopoverAnchor } from '@/lib/ai/popover-position';
import { triggerHaptic } from '@/lib/haptics';
import { cn } from '@/lib/utils';

export interface AiMessageBubbleProps {
  message: ChatMessage;
  isLast: boolean;
  streaming: boolean;
  /** 长按、右键或键盘打开消息操作面板。 */
  onOpenActions: (message: ChatMessage, anchor: PopoverAnchor) => void;
  /** 最后一条失败消息的快捷重试。 */
  onRetry: () => void;
  /** 点击服务端引用时切换账本并跳转下钻。 */
  onCitationClick: (citation: AiCitation) => void;
}

const STATUS_LABEL: Partial<Record<ChatMessage['status'], string>> = {
  streaming: '生成中',
  stopped: '已停止',
  interrupted: '生成中断',
  failed: '生成失败',
};

const LONG_PRESS_MS = 450;

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

/**
 * 单条消息气泡。
 *
 * 用户消息和助手消息都支持长按/右键/键盘打开操作面板；助手消息底部常驻复制按钮。
 * 气泡本身禁用文本选择，避免移动端长按触发系统选择菜单；需要选择文本时走操作面板。
 */
export function AiMessageBubble({
  message,
  isLast,
  streaming,
  onOpenActions,
  onRetry,
  onCitationClick,
}: AiMessageBubbleProps): React.JSX.Element {
  const isUser = message.role === 'user';
  const [copied, setCopied] = React.useState(false);
  const copyTimerRef = React.useRef<number | null>(null);
  const longPressTimerRef = React.useRef<number | null>(null);
  const pressOriginRef = React.useRef<{ x: number; y: number } | null>(null);
  // 长按后松手可能补发 click（例如链接），需要吞掉这一次点击。
  const suppressClickRef = React.useRef(false);
  const suppressTimerRef = React.useRef<number | null>(null);
  const bubbleRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
    };
  }, []);

  /**
   * 打开操作浮层。
   * 触摸/鼠标使用触点坐标，让菜单贴着手指出现；键盘操作退回气泡中心。
   */
  const openActions = (origin?: { x: number; y: number }): void => {
    if (origin) {
      onOpenActions(message, origin);
      return;
    }
    const element = bubbleRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    onOpenActions(message, {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
  };

  const clearLongPress = (): void => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  };

  /** 触摸长按 450ms 打开面板；从链接/按钮上开始的手势不拦截。 */
  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse') return;
    if (event.target instanceof Element && event.target.closest('button')) return;
    clearLongPress();
    pressOriginRef.current = { x: event.clientX, y: event.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      suppressClickRef.current = true;
      if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = window.setTimeout(() => {
        suppressClickRef.current = false;
        suppressTimerRef.current = null;
      }, 600);
      triggerHaptic(10);
      const origin = pressOriginRef.current;
      if (origin) openActions(origin);
    }, LONG_PRESS_MS);
  };

  /** 手指移动超过 10px 视为滚动/拖动，取消长按。 */
  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const origin = pressOriginRef.current;
    if (!origin) return;
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) clearLongPress();
  };

  /** 长按打开浮层后吞掉一次 click，避免顺带打开链接或触发按钮。 */
  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>): void => {
    event.preventDefault();
    openActions({ x: event.clientX, y: event.clientY });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      openActions();
    }
  };

  const handleCopy = async (): Promise<void> => {
    const ok = await copyText(message.content);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1500);
  };

  const statusLabel = STATUS_LABEL[message.status];

  return (
    <div className={cn('flex flex-col', isUser ? 'items-end' : 'items-start')}>
      <div
        ref={bubbleRef}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={clearLongPress}
        onPointerCancel={clearLongPress}
        onPointerLeave={clearLongPress}
        onClickCapture={handleClickCapture}
        onContextMenu={handleContextMenu}
        onKeyDown={handleKeyDown}
        aria-label={isUser ? '我的消息，长按打开操作' : '助手消息，长按打开操作'}
        aria-haspopup="menu"
        className={cn(
          'ai-message-bubble max-w-[88%] select-none rounded-2xl px-3.5 py-2.5 outline-none',
          'focus-visible:ring-2 focus-visible:ring-primary/40',
          isUser
            ? 'rounded-br-md bg-primary text-sm text-white'
            : 'rounded-bl-md border border-app-border bg-app-card text-text-main',
        )}
      >
        {isUser ? (
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        ) : (
          <>
            <AiToolProgress steps={message.toolProgress} summary={message.toolSummary} />
            {message.content.length > 0 ? (
              <MarkdownMessage content={message.content} />
            ) : message.status === 'streaming' ? (
              <p className="flex items-center gap-1.5 text-sm text-text-muted">
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                正在生成…
              </p>
            ) : (
              <p className="text-sm text-text-muted">
                {message.status === 'failed'
                  ? '本次没有生成内容'
                  : message.status === 'stopped'
                    ? '已停止生成'
                    : '生成中断，未收到内容'}
              </p>
            )}
            {message.error && (
              <p className="mt-1.5 text-xs text-rose-600">
                {message.error.title}：{message.error.message}
              </p>
            )}
            {message.citations && message.citations.length > 0 && (
              <AiCitationList citations={message.citations} onSelect={onCitationClick} />
            )}
          </>
        )}
      </div>

      {!isUser && (
        <div className="mt-1 flex max-w-[88%] flex-wrap items-center gap-2 pl-1 text-[11px] text-text-tertiary">
          {/* 常驻复制按钮：固定在气泡左下方，不依赖长按。 */}
          {message.content.length > 0 && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              aria-label="复制回答"
              className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-text-muted hover:bg-app-card-subtle hover:text-text-main"
            >
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              {copied ? '已复制' : '复制'}
            </button>
          )}
          {message.model && <span className="truncate">{message.model}</span>}
          {statusLabel && (
            <span className={message.status === 'failed' ? 'text-rose-600' : undefined}>
              {statusLabel}
            </span>
          )}
          <span>{formatTime(message.createdAt)}</span>
          {message.dataAsOf && (
            <span>数据截至 {formatTime(message.dataAsOf)}</span>
          )}
          {isLast && !streaming && message.status !== 'complete' && (
            <button
              type="button"
              className="inline-flex items-center gap-1 font-medium text-primary"
              onClick={onRetry}
            >
              <RotateCcw size={11} aria-hidden="true" />
              重试
            </button>
          )}
        </div>
      )}
    </div>
  );
}
