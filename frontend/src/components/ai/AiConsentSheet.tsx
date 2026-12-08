'use client';

import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import { BottomSheet, SHEET_BODY_SCROLL_ALONE } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';

/**
 * 隐私同意面板属性；busy 用于防止保存同意时重复点击。
 */
export interface AiConsentSheetProps {
  open: boolean;
  onAgree: () => void;
  onDecline: () => void;
  busy?: boolean;
}

/**
 * 首次同意必须展示的说明要点。
 * 顺序按需求 §5.6.1：数据去向、费用、转发与不持久化、境外处理、本地历史、内容准确性、Key 保管。
 */
const POINTS: readonly string[] = [
  '你输入的文本和对话上下文会发送到你填写的模型服务地址，小宝记账只负责转发。',
  '小宝记账不内置模型、不代付模型费用，模型服务由你自行选择。',
  '转发期间平台会短暂使用你的 API Key 和请求内容，但不会保存到数据库、日志、磁盘或缓存。',
  '模型服务可能位于境外，数据处理受该服务隐私政策约束。',
  '对话历史只保存在当前设备，不上传平台服务器。',
  'AI 生成内容可能不准确，仅供参考，不构成财务、投资、税务或法律建议。',
  '请妥善保管 API Key，并在共用设备上及时清除配置和历史。',
];

/** 首次进入助手页（或说明版本升级）时的隐私同意；未同意前不发送任何请求。 */
/**
 * 隐私说明与同意入口。
 * 未同意前输入区禁用、不发送任何模型请求；“暂不使用”只关闭面板，可再次打开。
 */
export function AiConsentSheet({
  open,
  onAgree,
  onDecline,
  busy = false,
}: AiConsentSheetProps): React.JSX.Element {
  return (
    <BottomSheet open={open} onOpenChange={(next) => (!next ? onDecline() : undefined)} title="使用 AI 助手前请阅读">
      <div className={SHEET_BODY_SCROLL_ALONE}>
        <div className="flex items-center gap-2 text-primary">
          <ShieldCheck size={18} aria-hidden="true" />
          <p className="text-sm font-semibold">隐私与数据说明</p>
        </div>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-text-main">
          {POINTS.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-text-tertiary">
          隐私政策与用户协议将在上线前接入；当前先展示完整说明。选择「暂不使用」不会发送任何请求。
        </p>
        <div className="mt-4 space-y-2">
          <Button type="button" className="w-full" onClick={onAgree} isLoading={busy} loadingText="正在保存">
            同意并继续
          </Button>
          <Button type="button" variant="outline" className="w-full" onClick={onDecline} disabled={busy}>
            暂不使用
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
