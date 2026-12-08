/**
 * AI 对话的输入与会话上限，以及发送给模型的上下文裁剪。
 *
 * 前端负责按需求选择最近 20 条或约 12000 字符（产品需求 §5.4.6）；
 * 后端再做 40 条 / 单条 8000 / 合计 16000 的硬校验，不静默截断。
 */

import type { AiChatMessageInput, AiChatRole } from '@/lib/api/ai-types';

/**
 * 对话输入与会话上限。
 * 输入 4000 字符、会话 200 条、本地 50 个会话；上下文取最近 20 条或 12000 字符，后端另有 40 条/16000 字符硬上限。
 */
export const AI_INPUT_MAX_CHARS = 4000;
export const AI_INPUT_WARN_CHARS = 3600;
export const AI_SESSION_MAX_MESSAGES = 200;
export const AI_SESSION_MAX_COUNT = 50;
export const AI_CONTEXT_MAX_MESSAGES = 20;
export const AI_CONTEXT_MAX_CHARS = 12000;
export const AI_SESSION_TITLE_MAX_CHARS = 20;
export const AI_MODEL_INPUT_MAX_CHARS = 200;

/**
 * 裁剪上下文用的最简消息结构，只保留角色和正文。
 */
export interface ChatContextMessage {
  role: AiChatRole;
  content: string;
}

/**
 * 上下文裁剪结果；omittedCount > 0 时界面提示“较早的对话已省略”。
 */
export interface ChatContextResult {
  messages: ChatContextMessage[];
  omittedCount: number;
}

/** 按 Unicode 码点计数，避免 emoji 被算成两个字符。 */
/**
 * 按 Unicode 码点计数，避免 emoji 被算成两个字符。
 */
export function countCharacters(text: string): number {
  return Array.from(text).length;
}

/**
 * 判断单条输入是否在上限内，供发送前校验和字数提示共用。
 */
export function isWithinInputLimit(text: string): boolean {
  return countCharacters(text) <= AI_INPUT_MAX_CHARS;
}

/**
 * 计算还可输入的字数；负数表示已超限。
 */
export function remainingInputCharacters(text: string): number {
  return AI_INPUT_MAX_CHARS - countCharacters(text);
}

/**
 * 从最近消息向前取上下文：最多 20 条、约 12000 字符，超出部分从最早开始省略。
 * 最后一条消息始终保留（单条输入上限 4000，不会突破 12000）；后端只做硬校验，不会替前端静默截断。
 */
export function buildChatContext(
  messages: readonly ChatContextMessage[],
  options: { maxMessages?: number; maxChars?: number } = {},
): ChatContextResult {
  const maxMessages = options.maxMessages ?? AI_CONTEXT_MAX_MESSAGES;
  const maxChars = options.maxChars ?? AI_CONTEXT_MAX_CHARS;
  // 失败/停止后可能留下空内容的助手消息；后端要求每条消息至少 1 个字符，
  // 这类占位消息不能进入下一次请求上下文。
  const usable = messages.filter((message) => message.content.trim().length > 0);
  const selected: ChatContextMessage[] = [];
  let usedChars = 0;

  for (let index = usable.length - 1; index >= 0; index -= 1) {
    const message = usable[index];
    if (!message) continue;
    const length = countCharacters(message.content);
    const isLast = selected.length === 0;
    if (!isLast && (selected.length >= maxMessages || usedChars + length > maxChars)) {
      break;
    }
    selected.push({ role: message.role, content: message.content });
    usedChars += length;
  }

  selected.reverse();
  return { messages: selected, omittedCount: usable.length - selected.length };
}

/** 组装请求前再确认角色和顺序，避免把系统提示词或空消息发给后端。 */
/**
 * 把本地消息映射为请求体消息。
 * 只保留 role/content，避免把本地状态字段发给后端。
 */
export function toChatRequestMessages(messages: readonly ChatContextMessage[]): AiChatMessageInput[] {
  return messages.map((message) => ({ role: message.role, content: message.content }));
}
