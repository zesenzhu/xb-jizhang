'use client';

import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import { BottomSheet, SHEET_BODY_SCROLL_ALONE } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';

export interface AiLedgerConsentSheetProps {
  open: boolean;
  onAgree: () => void;
  onDecline: () => void;
  busy?: boolean;
}

const POINTS: readonly string[] = [
  '开启后，AI 只读取你在助手页选中的当前账本，不会自动读取其他账本。',
  '发送给模型服务的内容包括：你的问题、账本名称、币种、时区、角色、统计结果、必要的账单摘要和分类/账户/付款人名称。',
  '账本 ID、用户 ID、账单内部 ID、邮箱、用户名、附件和登录凭证不会发送给模型；账本 ID 只在服务端用于权限校验。',
  '默认不发送账单备注；只有你单独开启“允许读取账单备注”后，备注才会进入检索和回答。',
  '请求经小宝记账服务转发，平台不保存账本数据、对话正文和 API Key 到数据库、日志或缓存。',
  '模型服务可能位于境外，数据处理受该服务隐私政策约束；AI 回答可能不准确，数据以账本页面为准。',
  '你可以随时关闭账本数据读取；关闭后不再查询账本，但本地历史仍保留。',
];

/**
 * 第八期账本数据专用说明。
 *
 * 与第七期通用对话说明分开同意，版本升级后需要重新确认；
 * 只有同意后设置页才写入 dataAccessEnabled。
 */
export function AiLedgerConsentSheet({
  open,
  onAgree,
  onDecline,
  busy = false,
}: AiLedgerConsentSheetProps): React.JSX.Element {
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => (!next ? onDecline() : undefined)}
      title="允许 AI 读取账本数据"
    >
      <div className={SHEET_BODY_SCROLL_ALONE}>
        <div className="flex items-center gap-2 text-primary">
          <ShieldCheck size={18} aria-hidden="true" />
          <p className="text-sm font-semibold">数据范围与隐私说明</p>
        </div>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-text-main">
          {POINTS.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <div className="mt-4 space-y-2">
          <Button
            type="button"
            className="w-full"
            onClick={onAgree}
            isLoading={busy}
            loadingText="正在保存"
          >
            同意并继续
          </Button>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={onDecline}
            disabled={busy}
          >
            暂不开启
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
