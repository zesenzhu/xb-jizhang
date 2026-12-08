'use client';

import * as React from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  AI_INPUT_MAX_CHARS,
  AI_INPUT_WARN_CHARS,
  countCharacters,
} from '@/lib/ai/limits';

/**
 * 输入区属性。
 * streaming 时发送禁用、停止可用；disabled 由离线、未同意或未配置等外部状态决定。
 */
export interface AiComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  disabled: boolean;
  disabledReason?: string | null;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

/** 多行输入：移动端回车换行，桌面 Ctrl/Cmd+Enter 发送；生成中发送禁用、停止可用。 */
/**
 * 多行输入与发送/停止按钮。
 * 移动端回车只换行，桌面 Ctrl/Cmd+Enter 发送；输入超过 4000 字禁止发送并提示。
 */
export function AiComposer({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  disabled,
  disabledReason = null,
  inputRef,
}: AiComposerProps): React.JSX.Element {
  const internalRef = React.useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = inputRef ?? internalRef;
  const characters = countCharacters(value);
  const overLimit = characters > AI_INPUT_MAX_CHARS;
  const remaining = AI_INPUT_MAX_CHARS - characters;

  // 内容变化时重算高度：最多 6 行；未超过上限时隐藏滚动条，避免单行输入出现竖条。
  React.useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    const contentHeight = textarea.scrollHeight;
    textarea.style.height = `${Math.min(contentHeight, 144)}px`;
    // 未超过最大高度时隐藏滚动条，避免单行输入也出现竖向滚动条。
    textarea.style.overflowY = contentHeight > 144 ? 'auto' : 'hidden';
  }, [value, textareaRef]);

  // 快捷键发送只支持桌面组合键，避免移动端回车误发送。
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!streaming && !disabled && !overLimit && value.trim().length > 0) onSend();
    }
  };

  const canSend = !streaming && !disabled && !overLimit && value.trim().length > 0;

  return (
    <div className="space-y-1.5">
      <div className="flex items-end gap-2">
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          maxLength={AI_INPUT_MAX_CHARS + 1}
          placeholder="输入消息……"
          disabled={disabled}
          aria-label="消息输入框"
          className={cn(
            'max-h-36 min-h-10 flex-1 resize-none rounded-2xl border border-app-border bg-app-card px-3.5 py-2.5 text-sm text-text-main placeholder:text-text-muted',
            'focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20',
            'disabled:cursor-not-allowed disabled:bg-app-card-subtle',
            overLimit ? 'border-rose-500' : undefined,
          )}
        />
        {streaming ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onStop}
            aria-label="停止生成"
            className="shrink-0 rounded-2xl"
          >
            <Square size={16} aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            size="icon"
            onClick={onSend}
            disabled={!canSend}
            aria-label="发送消息"
            className="shrink-0 rounded-2xl"
          >
            <ArrowUp size={18} aria-hidden="true" />
          </Button>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-text-tertiary">
        <span>{disabledReason ?? 'AI 生成内容仅供参考'}</span>
        {remaining <= AI_INPUT_MAX_CHARS - AI_INPUT_WARN_CHARS && (
          <span className={overLimit ? 'font-medium text-rose-600' : undefined}>
            {overLimit ? `已超出 ${-remaining} 字` : `还可输入 ${remaining} 字`}
          </span>
        )}
      </div>
    </div>
  );
}
