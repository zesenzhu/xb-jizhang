/**
 * 本地会话标题：取第一条用户消息前 20 个字符，合并空白，空内容回退“新对话”。
 * 与产品需求 §5.5 的规则保持一致。
 */

import { AI_SESSION_TITLE_MAX_CHARS } from '@/lib/ai/limits';

export function buildSessionTitle(firstUserContent: string | null | undefined): string {
  const collapsed = (firstUserContent ?? '').replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) return '新对话';
  return Array.from(collapsed).slice(0, AI_SESSION_TITLE_MAX_CHARS).join('');
}
