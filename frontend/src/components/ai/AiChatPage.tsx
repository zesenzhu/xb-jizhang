'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ArrowDown, History as HistoryIcon, Loader2, Plus, RotateCcw } from 'lucide-react';
import { AiComposer } from '@/components/ai/AiComposer';
import { AiConsentSheet } from '@/components/ai/AiConsentSheet';
import { AiHistorySheet } from '@/components/ai/AiHistorySheet';
import { MarkdownMessage } from '@/components/ai/MarkdownMessage';
import { Button } from '@/components/ui/button';
import { ApiRequestError } from '@/lib/api/errors';
import { AiStreamError, isAiAbortError, streamAiChat } from '@/lib/api/ai-api';
import { mapAiError, type AiErrorDisplay } from '@/lib/ai/ai-error';
import { AI_CONSENT_VERSION } from '@/lib/ai/consent';
import { notifyAiChanged } from '@/lib/ai/ai-sync';
import { createAiMessageId } from '@/lib/ai/id';
import {
  AI_INPUT_MAX_CHARS,
  AI_SESSION_MAX_COUNT,
  AI_SESSION_MAX_MESSAGES,
  buildChatContext,
  countCharacters,
} from '@/lib/ai/limits';
import { buildSessionTitle } from '@/lib/ai/session-title';
import {
  clearAiHistory,
  createAiSession,
  deleteAiSession,
  getAiSettings,
  listAiMessages,
  listAiSessions,
  loadAiSummary,
  saveAiConsent,
  saveAiMessage,
  updateAiSession,
} from '@/lib/offline/ai-storage';
import type {
  AiMessageRecord,
  AiSessionRecord,
  AiSettingsRecord,
} from '@/lib/offline/ai-storage-types';
import type { AiChatRole, AiMessageStatus } from '@/lib/api/ai-types';
import { useAiStore } from '@/store/aiStore';
import { useOfflineStore } from '@/store/offlineStore';
import { useVisualViewport } from '@/lib/viewport/use-visual-viewport';
import { useUserAuthStore } from '@/store/userAuthStore';
import { cn } from '@/lib/utils';

interface ChatMessage {
  id: string;
  role: AiChatRole;
  content: string;
  status: AiMessageStatus;
  model: string | null;
  createdAt: string;
}

const SUGGESTIONS: readonly string[] = [
  '帮我写一条记账备注',
  '解释一下复式记账',
  '给我一个每月存钱的小计划',
];

const STATUS_LABEL: Partial<Record<AiMessageStatus, string>> = {
  streaming: '生成中',
  stopped: '已停止',
  interrupted: '生成中断',
  failed: '生成失败',
};

function toChatMessage(record: AiMessageRecord): ChatMessage {
  return {
    id: record.messageId,
    role: record.role,
    content: record.content,
    // 上次关闭页面时仍在生成的回复，重新打开后按“生成中断”处理。
    status: record.status === 'streaming' ? 'interrupted' : record.status,
    model: record.model,
    createdAt: record.createdAt,
  };
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

export function AiChatPage(): React.JSX.Element {
  const router = useRouter();
  const userId = useUserAuthStore((state) => state.currentUser?.id ?? null);
  const aiStatus = useAiStore((state) => state.status);
  const aiEnabled = useAiStore((state) => state.enabled);
  const hasConfig = useAiStore((state) => state.hasConfig);
  const consentAgreed = useAiStore((state) => state.consentAgreed);
  const setSummary = useAiStore((state) => state.setSummary);
  const isOnline = useOfflineStore((state) => state.isOnline);
  // 键盘弹出时 visualViewport 变小：整个对话容器跟着缩短，输入框始终在键盘上方。
  const { keyboardInset } = useVisualViewport();

  const [settings, setSettings] = React.useState<AiSettingsRecord | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [session, setSession] = React.useState<AiSessionRecord | null>(null);
  const [sessions, setSessions] = React.useState<AiSessionRecord[]>([]);
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [input, setInput] = React.useState('');
  const [streaming, setStreaming] = React.useState(false);
  const [error, setError] = React.useState<AiErrorDisplay | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [omitted, setOmitted] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [consentDismissed, setConsentDismissed] = React.useState(false);
  const [consentBusy, setConsentBusy] = React.useState(false);
  const [storageFailed, setStorageFailed] = React.useState(false);
  const [showScrollDown, setShowScrollDown] = React.useState(false);

  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement | null>(null);
  const autoFollowRef = React.useRef(true);
  const abortRef = React.useRef<AbortController | null>(null);
  const stoppedRef = React.useRef(false);
  const sendingRef = React.useRef(false);
  const persistTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRef = React.useRef<AiSessionRecord | null>(null);
  const messagesRef = React.useRef<ChatMessage[]>([]);
  const settingsRef = React.useRef<AiSettingsRecord | null>(null);

  React.useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  React.useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  React.useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // 未开启或配置不完整时回到“我的”，由页面提示下一步。
  React.useEffect(() => {
    if (aiStatus !== 'ready') return;
    if (!aiEnabled || !hasConfig) router.replace('/user/profile?ai=disabled');
  }, [aiStatus, aiEnabled, hasConfig, router]);

  React.useEffect(() => {
    if (!userId || aiStatus !== 'ready' || !aiEnabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const [record, sessionList] = await Promise.all([
          getAiSettings(userId),
          listAiSessions(userId),
        ]);
        if (cancelled) return;
        setSettings(record);
        setSessions(sessionList);
        const latest = sessionList[0];
        if (latest) {
          const records = await listAiMessages(userId, latest.sessionId);
          if (cancelled) return;
          setSession(latest);
          setMessages(records.map(toChatMessage));
        }
      } catch {
        if (!cancelled) setStorageFailed(true);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, aiStatus, aiEnabled]);

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (!autoFollowRef.current) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages]);

  React.useEffect(() => {
    if (keyboardInset === 0 || !autoFollowRef.current) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [keyboardInset]);

  const persistNow = React.useCallback(
    async (sessionRecord: AiSessionRecord, msgs: ChatMessage[]): Promise<void> => {
      if (!userId) return;
      try {
        const now = new Date().toISOString();
        for (const [index, message] of msgs.entries()) {
          const record: Omit<AiMessageRecord, 'key'> = {
            userId,
            sessionId: sessionRecord.sessionId,
            messageId: message.id,
            seq: index + 1,
            role: message.role,
            content: message.content,
            status: message.status,
            model: message.model,
            createdAt: message.createdAt,
          };
          await saveAiMessage(record);
        }
        const firstUser = msgs.find((message) => message.role === 'user');
        await updateAiSession(sessionRecord.key, {
          messageCount: msgs.length,
          title: buildSessionTitle(firstUser?.content ?? null),
          model: settingsRef.current?.model ?? sessionRecord.model,
          updatedAt: now,
        });
        setSessions((previous) =>
          previous.map((item) =>
            item.sessionId === sessionRecord.sessionId
              ? { ...item, messageCount: msgs.length, updatedAt: now }
              : item,
          ),
        );
        setStorageFailed(false);
      } catch {
        setStorageFailed(true);
      }
    },
    [userId],
  );

  const schedulePersist = React.useCallback(
    (sessionRecord: AiSessionRecord): void => {
      if (persistTimerRef.current) return;
      persistTimerRef.current = setTimeout(() => {
        persistTimerRef.current = null;
        void persistNow(sessionRecord, messagesRef.current);
      }, 1000);
    },
    [persistNow],
  );

  const runGeneration = React.useCallback(
    async (context: ChatMessage[], sessionRecord: AiSessionRecord): Promise<void> => {
      const currentSettings = settingsRef.current;
      if (!currentSettings) return;

      const assistantId = createAiMessageId();
      const assistant: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        status: 'streaming',
        model: currentSettings.model,
        createdAt: new Date().toISOString(),
      };
      const baseMessages = [...context, assistant];
      setMessages(baseMessages);
      setStreaming(true);
      setError(null);
      setNotice(null);
      stoppedRef.current = false;

      const controller = new AbortController();
      abortRef.current = controller;

      let content = '';
      let currentModel = currentSettings.model;
      let done = false;
      let errorDisplay: AiErrorDisplay | null = null;

      const contextResult = buildChatContext(
        context.map((message) => ({ role: message.role, content: message.content })),
      );
      setOmitted(contextResult.omittedCount > 0);

      try {
        await streamAiChat(
          {
            baseUrl: currentSettings.baseUrl,
            apiKey: currentSettings.apiKey,
            model: currentSettings.model,
            messages: contextResult.messages,
          },
          {
            signal: controller.signal,
            onMeta: (model) => {
              currentModel = model;
            },
            onDelta: (delta) => {
              content += delta;
              setMessages((previous) =>
                previous.map((message) =>
                  message.id === assistantId ? { ...message, content } : message,
                ),
              );
              schedulePersist(sessionRecord);
            },
            onDone: () => {
              done = true;
            },
            onErrorEvent: (event) => {
              errorDisplay = mapAiError({
                code: event.code,
                reason: event.reason,
                retryAfterSeconds: event.retryAfterSeconds,
              });
              setError(errorDisplay);
            },
          },
        );
      } catch (cause) {
        if (isAiAbortError(cause)) {
          // 用户停止或离开页面：状态在 finally 中标记。
        } else if (cause instanceof AiStreamError) {
          errorDisplay = mapAiError({ kind: cause.kind });
          setError(errorDisplay);
        } else if (cause instanceof ApiRequestError) {
          errorDisplay = mapAiError({ code: cause.code, httpStatus: cause.status });
          setError(errorDisplay);
        } else {
          errorDisplay = mapAiError({ kind: 'network' });
          setError(errorDisplay);
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
        if (persistTimerRef.current) {
          clearTimeout(persistTimerRef.current);
          persistTimerRef.current = null;
        }
        // done 但没有任何内容属于空响应，必须按失败展示，不能停在“生成中”。
        const emptyDone = done && content.trim().length === 0;
        const status: AiMessageStatus = done && !emptyDone
          ? 'complete'
          : errorDisplay || emptyDone
            ? 'failed'
            : stoppedRef.current
              ? 'stopped'
              : 'interrupted';
        const finalMessages = baseMessages.map((message) =>
          message.id === assistantId
            ? { ...message, content, model: currentModel, status }
            : message,
        );
        setMessages(finalMessages);
        await persistNow(sessionRecord, finalMessages);
        if (emptyDone) setError(mapAiError({ code: 50207 }));
      }
    },
    [persistNow, schedulePersist],
  );

  const sendMessage = async (): Promise<void> => {
    if (!userId || !settings || streaming || !consentAgreed || !isOnline || sendingRef.current) return;
    const text = input.trim();
    if (text.length === 0) return;
    if (countCharacters(text) > AI_INPUT_MAX_CHARS) {
      setError(mapAiError({ code: 40074 }));
      return;
    }
    if (messages.length >= AI_SESSION_MAX_MESSAGES) {
      setNotice('当前对话过长，请新建对话');
      return;
    }

    sendingRef.current = true;
    try {
      let sessionRecord = sessionRef.current;
      if (!sessionRecord && sessions.length >= AI_SESSION_MAX_COUNT) {
        if (!window.confirm('本地最多保留 50 个会话，继续将删除最早会话，确定吗？')) return;
        const oldest = sessions[sessions.length - 1];
        if (oldest) {
          await deleteAiSession(userId, oldest.sessionId);
          setSessions((previous) =>
            previous.filter((item) => item.sessionId !== oldest.sessionId),
          );
        }
      }
      if (!sessionRecord) {
        sessionRecord = await createAiSession({
          userId: userId ?? '',
          model: settings.model,
          title: buildSessionTitle(text),
        });
        setSession(sessionRecord);
        setSessions((previous) => [sessionRecord as AiSessionRecord, ...previous]);
      }

      const userMessage: ChatMessage = {
        id: createAiMessageId(),
        role: 'user',
        content: text,
        status: 'complete',
        model: null,
        createdAt: new Date().toISOString(),
      };
      const nextMessages = [...messagesRef.current, userMessage];
      setMessages(nextMessages);
      setInput('');
      await runGeneration(nextMessages, sessionRecord);
    } catch {
      setStorageFailed(true);
    } finally {
      sendingRef.current = false;
    }
  };

  const handleStop = (): void => {
    stoppedRef.current = true;
    abortRef.current?.abort();
  };

  const handleRetry = (): void => {
    if (streaming || !sessionRef.current) return;
    const current = messagesRef.current;
    let index = current.length - 1;
    while (index >= 0 && current[index]?.role !== 'assistant') index -= 1;
    if (index < 0) return;
    const context = current.slice(0, index);
    if (context.length === 0) return;
    setError(null);
    void runGeneration(context, sessionRef.current);
  };

  const handleNewChat = async (): Promise<void> => {
    if (streaming) return;
    if (messagesRef.current.length === 0) {
      inputRef.current?.focus();
      return;
    }
    if (sessions.length >= AI_SESSION_MAX_COUNT) {
      if (!window.confirm('本地最多保留 50 个会话，继续将删除最早会话，确定吗？')) return;
      const oldest = sessions[sessions.length - 1];
      if (oldest && userId) {
        await deleteAiSession(userId, oldest.sessionId);
        setSessions((previous) =>
          previous.filter((item) => item.sessionId !== oldest.sessionId),
        );
      }
    }
    setSession(null);
    setMessages([]);
    setInput('');
    setError(null);
    setOmitted(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleSelectSession = async (target: AiSessionRecord): Promise<void> => {
    if (!userId) return;
    const records = await listAiMessages(userId, target.sessionId);
    setSession(target);
    setMessages(records.map(toChatMessage));
    setHistoryOpen(false);
    setError(null);
    setOmitted(false);
  };

  const handleDeleteSession = async (target: AiSessionRecord): Promise<void> => {
    if (!userId) return;
    try {
      await deleteAiSession(userId, target.sessionId);
      setSessions((previous) => previous.filter((item) => item.sessionId !== target.sessionId));
      if (sessionRef.current?.sessionId === target.sessionId) {
        setSession(null);
        setMessages([]);
      }
    } catch {
      setStorageFailed(true);
    }
  };

  const handleClearHistory = async (): Promise<void> => {
    if (!userId) return;
    try {
      await clearAiHistory(userId);
      setSessions([]);
      setSession(null);
      setMessages([]);
    } catch {
      setStorageFailed(true);
    }
  };

  const handleAgree = async (): Promise<void> => {
    if (!userId) return;
    setConsentBusy(true);
    try {
      await saveAiConsent({
        userId,
        version: AI_CONSENT_VERSION,
        agreedAt: new Date().toISOString(),
      });
      setSummary(await loadAiSummary(userId, AI_CONSENT_VERSION));
      notifyAiChanged(userId, 'consent-changed');
      setConsentDismissed(false);
    } catch {
      setStorageFailed(true);
    } finally {
      setConsentBusy(false);
    }
  };

  const handleScroll = (): void => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    autoFollowRef.current = distance < 80;
    setShowScrollDown(distance > 120);
  };

  const scrollToBottom = (): void => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
    autoFollowRef.current = true;
    setShowScrollDown(false);
  };

  if (aiStatus !== 'ready' || (aiEnabled && !loaded)) {
    return (
      <div className="flex h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] items-center justify-center gap-2 text-sm text-text-muted sm:h-[calc(100dvh-2.75rem)]">
        <Loader2 size={16} className="animate-spin" aria-hidden="true" />
        正在准备 AI 助手
      </div>
    );
  }

  if (!aiEnabled || !hasConfig) return <></>;

  const modelName = settings?.model ?? '未配置模型';
  // 首次进入或版本升级时自动展示隐私说明；“暂不使用”只在本次页面会话内收起。
  const consentOpen = aiEnabled && !consentAgreed && !consentDismissed;

  const disabledReason = !isOnline
    ? '当前离线，联网后可发送'
    : !consentAgreed
      ? '请先阅读并同意隐私说明'
      : !settings
        ? '正在读取配置'
        : null;
  const composerDisabled = !consentAgreed || !isOnline || !settings || streaming;

  return (
    <div
      className="flex h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] flex-col sm:h-[calc(100dvh-2.75rem)]"
      style={keyboardInset > 0 ? { height: `calc(100dvh - ${keyboardInset}px)` } : undefined}
    >
      <header className="flex shrink-0 items-center gap-1 px-4 pb-2 pt-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-semibold text-text-main">AI 助手</h1>
          <p className="truncate text-xs text-text-tertiary" title={modelName}>
            {modelName}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="对话历史"
          onClick={() => setHistoryOpen(true)}
        >
          <HistoryIcon size={18} aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="新建对话"
          onClick={() => void handleNewChat()}
          disabled={streaming}
        >
          <Plus size={19} aria-hidden="true" />
        </Button>
      </header>

      {!isOnline && (
        <p className="mx-4 mb-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
          当前离线：可以查看历史，恢复网络后才能发送。
        </p>
      )}
      {!consentAgreed && !consentOpen && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
          <span>同意隐私说明后才能发送消息。</span>
          <button
            type="button"
            className="shrink-0 font-medium text-primary"
            onClick={() => setConsentDismissed(false)}
          >
            查看隐私说明
          </button>
        </div>
      )}
      {storageFailed && (
        <p className="mx-4 mb-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700" role="status">
          本地历史保存失败，关闭页面后可能丢失。
        </p>
      )}
      {notice && (
        <p className="mx-4 mb-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
          {notice}
        </p>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-3"
      >
        {omitted && (
          <p className="pt-2 text-center text-[11px] text-text-tertiary">较早的对话已省略</p>
        )}

        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 py-8 text-center">
            <p className="max-w-sm text-sm text-text-main">
              已连接 {modelName}。本期先支持通用对话，账本数据问答将在后续版本开放。
            </p>
            <div className="flex w-full max-w-sm flex-col gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => {
                    setInput(suggestion);
                    inputRef.current?.focus();
                  }}
                  className="rounded-xl border border-app-border bg-app-card px-3 py-2 text-left text-sm text-text-main transition-colors hover:bg-app-card-subtle"
                >
                  {suggestion}
                </button>
              ))}
            </div>
            {!consentAgreed && !consentOpen && (
              <button
                type="button"
                className="text-xs font-medium text-primary"
                onClick={() => setConsentDismissed(false)}
              >
                查看隐私说明
              </button>
            )}
          </div>
        ) : (
          messages.map((message) => {
            const isUser = message.role === 'user';
            const isLast = message.id === messages[messages.length - 1]?.id;
            const statusLabel = STATUS_LABEL[message.status];
            return (
              <div key={message.id} className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
                <div
                  className={cn(
                    'max-w-[88%] rounded-2xl px-3.5 py-2.5',
                    isUser
                      ? 'rounded-br-md bg-primary text-sm text-white'
                      : 'rounded-bl-md border border-app-border bg-app-card text-text-main',
                  )}
                >
                  {isUser ? (
                    <p className="whitespace-pre-wrap break-words">{message.content}</p>
                  ) : (
                    <>
                      {message.content.length > 0 ? (
                        <MarkdownMessage content={message.content} />
                      ) : message.status === 'streaming' ? (
                        <p className="flex items-center gap-1.5 text-sm text-text-muted">
                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                          正在生成…
                        </p>
                      ) : (
                        <p className="text-sm text-text-muted">
                          {message.status === 'failed'
                            ? '本次没有生成内容'
                            : message.status === 'stopped'
                              ? '已停止生成'
                              : '生成中断，未收到内容'}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-text-tertiary">
                        {message.model && <span className="truncate">{message.model}</span>}
                        {statusLabel && (
                          <span className={message.status === 'failed' ? 'text-rose-600' : undefined}>
                            {statusLabel}
                          </span>
                        )}
                        <span>{formatTime(message.createdAt)}</span>
                        {isLast && !streaming && message.status !== 'complete' && (
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 font-medium text-primary"
                            onClick={handleRetry}
                          >
                            <RotateCcw size={11} aria-hidden="true" />
                            重试
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="relative shrink-0 border-t border-app-border bg-app-bg px-4 pb-2 pt-2">
        {showScrollDown && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="回到底部"
            className="absolute -top-10 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-app-border bg-app-card px-3 py-1.5 text-xs text-text-main shadow-sm"
          >
            <ArrowDown size={13} aria-hidden="true" />
            回到底部
          </button>
        )}

        {error && (
          <div role="alert" className="mb-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <p className="font-semibold">{error.title}</p>
            <p className="mt-0.5">{error.message}</p>
            {error.retryable && (
              <button type="button" className="mt-1 font-medium text-primary" onClick={handleRetry}>
                重试
              </button>
            )}
          </div>
        )}

        <AiComposer
          value={input}
          onChange={setInput}
          onSend={() => void sendMessage()}
          onStop={handleStop}
          streaming={streaming}
          disabled={composerDisabled}
          disabledReason={disabledReason}
          inputRef={inputRef}
        />
      </div>

      <AiConsentSheet
        open={consentOpen}
        onAgree={() => void handleAgree()}
        onDecline={() => setConsentDismissed(true)}
        busy={consentBusy}
      />
      <AiHistorySheet
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        sessions={sessions}
        activeSessionId={session?.sessionId ?? null}
        onSelect={(target) => void handleSelectSession(target)}
        onDelete={handleDeleteSession}
        onClearAll={handleClearHistory}
      />
    </div>
  );
}
