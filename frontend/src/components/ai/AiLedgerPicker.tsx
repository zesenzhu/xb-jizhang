'use client';

import * as React from 'react';
import { Check, ShieldCheck } from 'lucide-react';
import { BottomSheet, SHEET_BODY_SCROLL_ALONE } from '@/components/ui/bottom-sheet';
import type { LedgerSummary } from '@/lib/api/ledger-types';
import { cn } from '@/lib/utils';

export interface AiLedgerPickerProps {
  open: boolean;
  ledgers: readonly LedgerSummary[];
  currentLedgerId: string | null;
  onOpenChange: (open: boolean) => void;
  onSelect: (ledger: LedgerSummary) => void;
}

export function ledgerRoleLabel(role: LedgerSummary['memberRole']): string {
  if (role === 'OWNER') return '所有者';
  if (role === 'EDITOR') return '成员';
  return '只读';
}

/** 账本选择器只负责选择；会话绑定、切换确认和工作区同步由页面处理。 */
export function AiLedgerPicker({
  open,
  ledgers,
  currentLedgerId,
  onOpenChange,
  onSelect,
}: AiLedgerPickerProps): React.JSX.Element {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="选择账本">
      <div className={SHEET_BODY_SCROLL_ALONE}>
        <p className="mb-3 text-xs text-text-tertiary">
          AI 只读取当前选中的账本，所有角色均为只读查询。
        </p>
        {ledgers.length === 0 ? (
          <p className="py-8 text-center text-sm text-text-muted">暂无可访问的账本</p>
        ) : (
          <ul className="space-y-1">
            {ledgers.map((ledger) => {
              const selected = ledger.id === currentLedgerId;
              return (
                <li key={ledger.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(ledger)}
                    aria-current={selected ? 'true' : undefined}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-xl px-3 py-3 text-left transition-colors',
                      selected ? 'bg-primary/10' : 'hover:bg-app-card-subtle',
                    )}
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <ShieldCheck size={16} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          'block truncate text-sm',
                          selected ? 'font-semibold text-primary' : 'text-text-main',
                        )}
                      >
                        {ledger.name}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-text-tertiary">
                        {ledgerRoleLabel(ledger.memberRole)} · {ledger.defaultCurrency} · 只读
                      </span>
                    </span>
                    {selected && <Check size={16} className="shrink-0 text-primary" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </BottomSheet>
  );
}
