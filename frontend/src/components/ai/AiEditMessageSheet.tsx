'use client';

import * as React from 'react';
import { BottomSheet, SHEET_BODY_SCROLL, SHEET_FOOTER } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { AI_INPUT_MAX_CHARS, countCharacters } from '@/lib/ai/limits';

export interface AiEditMessageSheetProps {
  open: boolean;
  initialText: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (text: string) => void;
}

/**
 * 修改用户消息。
 *
 * 只负责编辑文本；是否删除后续对话、如何重新生成由页面层确认和执行。
 */
export function AiEditMessageSheet({
  open,
  initialText,
  busy,
  onClose,
  onSubmit,
}: AiEditMessageSheetProps): React.JSX.Element {
  const [text, setText] = React.useState(initialText);
  const characters = countCharacters(text);
  const overLimit = characters > AI_INPUT_MAX_CHARS;

  return (
    <BottomSheet open={open} onOpenChange={(next) => (!next ? onClose() : undefined)} title="修改消息">
      <div className={`${SHEET_BODY_SCROLL} space-y-2`}>
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={6}
          aria-label="修改消息内容"
          className="w-full resize-none rounded-xl border border-app-border bg-app-card p-3 text-sm leading-relaxed text-text-main outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
        />
        <div className="flex items-center justify-between text-xs text-text-tertiary">
          <span>修改后将从这条消息重新生成，后续对话会被删除</span>
          <span className={overLimit ? 'font-medium text-rose-600' : undefined}>
            {characters}/{AI_INPUT_MAX_CHARS}
          </span>
        </div>
      </div>
      <div className={`${SHEET_FOOTER} flex gap-2`}>
        <Button type="button" variant="outline" className="flex-1" onClick={onClose} disabled={busy}>
          取消
        </Button>
        <Button
          type="button"
          className="flex-1"
          disabled={busy || overLimit || text.trim().length === 0}
          onClick={() => onSubmit(text.trim())}
        >
          保存并重新生成
        </Button>
      </div>
    </BottomSheet>
  );
}
