'use client';

import * as React from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { AiCitation } from '@/lib/api/ai-types';

export interface AiCitationListProps {
  citations: AiCitation[];
  onSelect: (citation: AiCitation) => void;
}

/** 服务端引用的来源列表；链接只来自 done.citations，不解析正文链接。 */
export function AiCitationList({ citations, onSelect }: AiCitationListProps): React.JSX.Element | null {
  if (citations.length === 0) return null;
  return (
    <div className="mt-2 border-t border-app-border/60 pt-2">
      <p className="mb-1 text-[11px] text-text-tertiary">数据来源</p>
      <div className="flex flex-col gap-1">
        {citations.map((citation) => (
          <button
            key={citation.id}
            type="button"
            onClick={() => onSelect(citation)}
            className="flex max-w-full items-center gap-1 text-left text-xs font-medium text-primary hover:underline"
          >
            <span className="truncate">{citation.label}</span>
            <ArrowUpRight size={11} className="shrink-0" aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}
