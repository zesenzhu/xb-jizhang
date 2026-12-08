'use client';

import * as React from 'react';
import { Check, ChevronDown, Keyboard } from 'lucide-react';
import { BottomSheet, SHEET_BODY_SCROLL_ALONE } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { AI_MODEL_INPUT_MAX_CHARS } from '@/lib/ai/limits';

/**
 * 模型选择属性。
 * models 为服务端返回的字符串数组；manualMode 表示使用手动输入，与列表单选互斥。
 */
export interface ModelPickerProps {
  models: readonly string[];
  value: string;
  onChange: (model: string) => void;
  manualMode: boolean;
  onManualModeChange: (manual: boolean) => void;
  disabled?: boolean;
  /** 当前值已经不在最新模型列表中。 */
  stale?: boolean;
  error?: string;
}

/**
 * 模型选择器：列表单选（超过 10 个支持搜索）+ 手动输入互斥。
 * 列表不可用或用户选择手动输入时切换为文本框；实际请求仍由父组件发起，这里不发网络请求。
 */
export function ModelPicker({
  models,
  value,
  onChange,
  manualMode,
  onManualModeChange,
  disabled = false,
  stale = false,
  error,
}: ModelPickerProps): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  // 搜索只在本地过滤，不重新请求模型列表；大小写不敏感。
  const filtered = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (keyword.length === 0) return models;
    return models.filter((model) => model.toLowerCase().includes(keyword));
  }, [models, query]);

  // 列表不可用时直接展示手动输入，避免用户卡在“先获取模型”这一步。
  if (manualMode || models.length === 0) {
    return (
      <div className="space-y-1.5">
        <Input
          value={value}
          maxLength={AI_MODEL_INPUT_MAX_CHARS}
          onChange={(event) => onChange(event.target.value)}
          placeholder="手动输入模型名称，例如 deepseek-chat"
          disabled={disabled}
          error={error}
          aria-label="模型"
        />
        {models.length > 0 && (
          <button
            type="button"
            className="text-xs font-medium text-primary"
            onClick={() => onManualModeChange(false)}
            disabled={disabled}
          >
            返回模型列表
          </button>
        )}
        {models.length === 0 && (
          <p className="text-xs text-text-tertiary">列表不可用时可直接输入模型名称</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-label="选择模型"
        className={cn(
          'flex h-10 w-full items-center justify-between rounded-xl border border-app-border bg-app-card px-3 text-left text-sm transition-colors',
          'focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20',
          'disabled:cursor-not-allowed disabled:bg-app-card-subtle disabled:text-text-muted',
          error ? 'border-rose-500' : undefined,
        )}
      >
        <span className={cn('truncate', value ? 'text-text-main' : 'text-text-muted')}>
          {value || '请选择模型'}
        </span>
        <ChevronDown size={16} className="shrink-0 text-text-tertiary" aria-hidden="true" />
      </button>
      {stale && (
        <p className="text-xs text-amber-600">当前模型不在最新列表中，可继续使用或重新选择</p>
      )}
      {error && <p className="text-xs text-rose-600">{error}</p>}

      <BottomSheet open={open} onOpenChange={setOpen} title="选择模型">
        <div className={cn(SHEET_BODY_SCROLL_ALONE, 'space-y-3')}>
          {models.length > 10 && (
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索模型"
              aria-label="搜索模型"
            />
          )}
          <ul role="listbox" aria-label="模型列表" className="space-y-1">
            {filtered.map((model) => {
              const selected = model === value;
              return (
                <li key={model}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onChange(model);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm',
                      selected ? 'bg-primary/10 text-primary' : 'text-text-main hover:bg-app-card-subtle',
                    )}
                  >
                    <span className="truncate">{model}</span>
                    {selected && <Check size={15} aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-text-muted">没有匹配的模型</li>
            )}
          </ul>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => {
              onManualModeChange(true);
              setOpen(false);
            }}
          >
            <Keyboard size={15} aria-hidden="true" />
            手动输入模型
          </Button>
        </div>
      </BottomSheet>
    </div>
  );
}
