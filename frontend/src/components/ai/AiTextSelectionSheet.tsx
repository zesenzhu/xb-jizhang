'use client';

import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import {
  BottomSheet,
  SHEET_BODY_SCROLL,
  SHEET_FOOTER,
} from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { copyText } from '@/lib/clipboard';

export interface AiTextSelectionSheetProps {
  open: boolean;
  text: string;
  onClose: () => void;
}

/**
 * 选择文本面板。
 *
 * 气泡本身禁用了选择，避免长按和系统选择菜单打架；这里提供一个只读 textarea，
 * 支持手动拖选、全选和复制。
 */
export function AiTextSelectionSheet({
  open,
  text,
  onClose,
}: AiTextSelectionSheetProps): React.JSX.Element {
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async (): Promise<void> => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1500);
  };

  return (
    <BottomSheet open={open} onOpenChange={(next) => (!next ? onClose() : undefined)} title="选择文本">
      <div className={SHEET_BODY_SCROLL}>
        <textarea
          ref={textareaRef}
          readOnly
          value={text}
          aria-label="消息全文"
          className="h-56 w-full resize-none rounded-xl border border-app-border bg-app-card p-3 text-sm leading-relaxed text-text-main outline-none focus-visible:border-primary"
        />
      </div>
      <div className={`${SHEET_FOOTER} flex gap-2`}>
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          onClick={() => textareaRef.current?.select()}
        >
          全选
        </Button>
        <Button type="button" className="flex-1" onClick={() => void handleCopy()}>
          {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {copied ? '已复制' : '复制'}
        </Button>
      </div>
    </BottomSheet>
  );
}
