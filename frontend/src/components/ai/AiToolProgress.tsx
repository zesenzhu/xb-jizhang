'use client';

import * as React from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type { AiToolProgressEvent } from '@/lib/api/ai-types';
import { cn } from '@/lib/utils';

export interface AiToolProgressProps {
  steps: AiToolProgressEvent[] | null;
  /** 历史恢复时只有摘要；当前生成中有实时步骤。 */
  summary: string[] | null;
}

/** 工具查询进度：只展示服务端 label，不展示工具名、参数或内部 ID。 */
export function AiToolProgress({ steps, summary }: AiToolProgressProps): React.JSX.Element | null {
  if (steps && steps.length > 0) {
    return (
      <div className="mb-1.5 space-y-1 rounded-lg bg-app-card-subtle/70 px-2.5 py-1.5 text-[11px] text-text-muted">
        {steps.slice(-3).map((step, index) => (
          <p key={`${step.label}-${index}`} className="flex items-center gap-1.5">
            {step.phase === 'start' ? (
              <Loader2 size={11} className="animate-spin" aria-hidden="true" />
            ) : step.phase === 'done' ? (
              <CheckCircle2 size={11} className="text-emerald-600" aria-hidden="true" />
            ) : (
              <AlertCircle size={11} className="text-rose-600" aria-hidden="true" />
            )}
            <span className={cn(step.phase === 'error' && 'text-rose-600')}>{step.label}</span>
          </p>
        ))}
      </div>
    );
  }

  if (summary && summary.length > 0) {
    return (
      <p className="mb-1.5 text-[11px] text-text-tertiary">
        已查询：{summary.slice(0, 3).join('、')}
        {summary.length > 3 ? ` 等 ${summary.length} 项` : ''}
      </p>
    );
  }

  return null;
}
