'use client';

import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

/** 保存后只展示掩码；完整值只在用户主动点击“显示”时临时进入输入框。 */
/**
 * 生成 Key 掩码：保留前 3 位与后 4 位。
 * 长度不足时全部隐藏，避免短 Key 被反推出过多字符。
 */
export function maskApiKey(key: string): string {
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 3)}****${key.slice(-4)}`;
}

/**
 * API Key 输入属性。
 * savedKey 存在且输入为空时表示沿用已保存的 Key。
 */
export interface ApiKeyFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** 已保存的 Key；编辑时留空表示沿用。 */
  savedKey?: string | null;
  error?: string;
  disabled?: boolean;
}

/**
 * API Key 输入框。
 * 默认密码态，点击“显示”临时展示；完整值只在用户主动操作时进入输入框。
 */
export function ApiKeyField({
  value,
  onChange,
  savedKey = null,
  error,
  disabled = false,
}: ApiKeyFieldProps): React.JSX.Element {
  const [visible, setVisible] = React.useState(false);
  const hasSavedKey = Boolean(savedKey);
  const maskedSaved = savedKey ? maskApiKey(savedKey) : '';

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Input
          type={visible ? 'text' : 'password'}
          value={visible && value.length === 0 && savedKey ? savedKey : value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={hasSavedKey ? `${maskedSaved}（留空沿用）` : '输入 API Key'}
          autoComplete="off"
          spellCheck={false}
          error={error}
          disabled={disabled}
          aria-label="API Key"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setVisible((current) => !current)}
          aria-pressed={visible}
          disabled={disabled}
        >
          {visible ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
          {visible ? '隐藏' : '显示'}
        </Button>
      </div>
      <p className="text-xs text-text-tertiary">只保存在当前设备，不会上传服务器</p>
    </div>
  );
}
