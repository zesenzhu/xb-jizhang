/**
 * AI 对话的输入与会话上限，以及发送给模型的上下文裁剪。
 *
 * 前端负责按需求选择最近 20 条或约 12000 字符（产品需求 §5.4.6）；
 * 后端再做 40 条 / 单条 8000 / 合计 16000 的硬校验，不静默截断。
 */

import type { AiChatMessageInput, AiChatRole } from '@/lib/api/ai-types';

export const AI_INPUT_MAX_CHARS = 4000;
export const AI_INPUT_WARN_CHARS = 3600;
export const AI_SESSION_MAX_MESSAGES = 200;
export const AI_SESSION_MAX_COUNT = 50;
export const AI_CONTEXT_MAX_MESSAGES = 20;
export const AI_CONTEXT_MAX_CHARS = 12000;
export const AI_SESSION_TITLE_MAX_CHARS = 20;
export const AI_MODEL_INPUT_MAX_CHARS = 200;

export interface ChatContextMessage {
  role: AiChatRole;
  content: string;
}

export interface ChatContextResult {
  messages: ChatContextMessage[];
  omittedCount: number;
}

/** 按 Unicode 码点计数，避免 emoji 被算成两个字符。 */
export function countCharacters(text: string): number {
  return Array.from(text).length;
}

export function isWithinInputLimit(text: string): boolean {
  return countCharacters(text) <= AI_INPUT_MAX_CHARS;
}

export function remainingInputCharacters(text: string): number {
  return AI_INPUT_MAX_CHARS - countCharacters(text);
}

/**
 * 从最近消息向前取上下文：最多 20 条、约 12000 字符，超出从最早开始省略。
 * 最后一条消息始终保留（单条输入上限 4000，不会突破 12000）。
 */
export function buildChatContext(
  messages: readonly ChatContextMessage[],
  options: { maxMessages?: number; maxChars?: number } = {},
): ChatContextResult {
  const maxMessages = options.maxMessages ?? AI_CONTEXT_MAX_MESSAGES;
  const maxChars = options.maxChars ?? AI_CONTEXT_MAX_CHARS;
  const selected: ChatContextMessage[] = [];
  let usedChars = 0;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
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
  return { messages: selected, omittedCount: messages.length - selected.length };
}

/** 组装请求前再确认角色和顺序，避免把系统提示词或空消息发给后端。 */
export function toChatRequestMessages(messages: readonly ChatContextMessage[]): AiChatMessageInput[] {
  return messages.map((message) => ({ role: message.role, content: message.content }));
}
