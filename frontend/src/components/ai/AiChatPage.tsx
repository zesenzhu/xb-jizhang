'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ChevronDown, History as HistoryIcon, Loader2, Plus } from 'lucide-react';
import { AiComposer } from '@/components/ai/AiComposer';
import { AiConsentSheet } from '@/components/ai/AiConsentSheet';
import { AiHistorySheet } from '@/components/ai/AiHistorySheet';
import { AiLedgerPicker, ledgerRoleLabel } from '@/components/ai/AiLedgerPicker';
import { AiEditMessageSheet } from '@/components/ai/AiEditMessageSheet';
import { AiMessageActionPopover } from '@/components/ai/AiMessageActionPopover';
import { AiMessageBubble } from '@/components/ai/AiMessageBubble';
import { AiTextSelectionSheet } from '@/components/ai/AiTextSelectionSheet';
import { Button } from '@/components/ui/button';
import { ApiRequestError } from '@/lib/api/errors';
import { AiStreamError, isAiAbortError, streamAiChat } from '@/lib/api/ai-api';
import {
  extractApiErrorDetail,
  mapAiError,
  type AiErrorDisplay,
} from '@/lib/ai/ai-error';
import { AI_CONSENT_VERSION, AI_LEDGER_CONSENT_VERSION } from '@/lib/ai/consent';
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
  deleteAiMessagesFrom,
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
import { notifyUserSessionExpired } from '@/lib/api/user-client';
import { getLedgers } from '@/lib/api/ledger-api';
import { queryKeys, queryStaleTime } from '@/lib/query/query-config';
import { switchLedger } from '@/lib/ledger/ledger-switch';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { buildCitationUrl } from '@/lib/ai/citation';
import type { AiCitation, AiLedgerContext } from '@/lib/api/ai-types';
import type { LedgerSummary } from '@/lib/api/ledger-types';
import { copyText } from '@/lib/clipboard';
import type { ChatMessage } from '@/lib/ai/chat-message';
import type { PopoverAnchor } from '@/lib/ai/popover-position';
import { cn } from '@/lib/utils';

/**
 * 对话页渲染用的消息结构。
 * 与 IndexedDB 记录的区别是只保留界面需要的字段，status 决定“正在生成/已停止/失败”的展示。
 */
// 空状态建议问题：只填入输入框，不自动发送，也不暗示本期能读取账本。
const SUGGESTIONS: readonly string[] = [
  '帮我写一条记账备注',
  '解释一下复式记账',
  '给我一个每月存钱的小计划',
];

// 账本数据模式的建议问题：只问当前账本，不暗示跨账本或未接入能力。
const LEDGER_SUGGESTIONS: readonly string[] = [
  '这个月花了多少？',
  '餐饮占比多少？',
  '哪天花得最多？',
  '找一下超过 500 的支出',
];

/**
 * 把本地消息记录转成界面消息。
 * 上次关闭时仍在 streaming 的消息按“生成中断”恢复，避免重新打开后永远显示正在生成。
 */
function toChatMessage(record: AiMessageRecord): ChatMessage {
  return {
    id: record.messageId,
    role: record.role,
    content: record.content,
    // 上次关闭页面时仍在生成的回复，重新打开后按“生成中断”处理。
    status: record.status === 'streaming' ? 'interrupted' : record.status,
    model: record.model,
    createdAt: record.createdAt,
    error:
      record.errorMessage && record.errorMessage.length > 0
        ? {
            title: record.errorTitle ?? '生成失败',
            message: record.errorMessage,
            kind: record.errorKind ?? 'unknown',
          }
        : null,
    citations: record.citations ?? null,
    toolSummary: record.toolSummary ?? null,
    dataAsOf: record.dataAsOf ?? null,
    toolProgress: null,
  };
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
  const dataAccessEnabled = useAiStore((state) => state.dataAccessEnabled);
  const includeNotes = useAiStore((state) => state.includeNotes);
  const currentLedgerId = useWorkspaceStore((state) => state.currentLedgerId);
  const setCurrentLedgerId = useWorkspaceStore((state) => state.setCurrentLedgerId);
  const queryClient = useQueryClient();
  // 键盘弹出时 visualViewport 变小：整个对话容器跟着缩短，输入框始终在键盘上方。
  const { keyboardInset } = useVisualViewport();

  // 页面状态：配置、会话/消息、生成态、错误与各类浮层；消息以组件状态为准，IndexedDB 负责恢复。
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
  // 消息操作：操作面板、选择文本面板、修改面板各自独立，关闭时清空目标。
  const [actionTarget, setActionTarget] = React.useState<ChatMessage | null>(null);
  const [actionAnchor, setActionAnchor] = React.useState<PopoverAnchor | null>(null);
  const [selectionTarget, setSelectionTarget] = React.useState<ChatMessage | null>(null);
  const [editTarget, setEditTarget] = React.useState<ChatMessage | null>(null);
  const [ledgerPickerOpen, setLedgerPickerOpen] = React.useState(false);
  const [pendingLedger, setPendingLedger] = React.useState<LedgerSummary | null>(null);
  const [ledgerContext, setLedgerContext] = React.useState<AiLedgerContext | null>(null);
  const [ledgerBlocked, setLedgerBlocked] = React.useState(false);

  // 账本列表复用工作区已有 Query，选择器只展示当前用户可访问的账本。
  const ledgersQuery = useQuery({
    queryKey: queryKeys.ledgers.list(),
    queryFn: () => getLedgers(),
    staleTime: queryStaleTime.ledgers,
    enabled: Boolean(userId),
  });
  const ledgers = ledgersQuery.data?.items ?? [];
  const sessionLedgerId = session?.ledgerId ?? pendingLedger?.id ?? null;
  const activeLedgerId = dataAccessEnabled ? sessionLedgerId ?? currentLedgerId : null;
  const activeLedger = ledgers.find((item) => item.id === activeLedgerId) ?? null;
  const ledgerUnavailable =
    dataAccessEnabled && ledgersQuery.isSuccess && Boolean(activeLedgerId) && activeLedger === null;
  const workspaceMismatch =
    dataAccessEnabled &&
    Boolean(session?.ledgerId) &&
    session?.ledgerId !== currentLedgerId &&
    messages.length > 0;
  const generalSessionBlocked =
    dataAccessEnabled && session !== null && session.ledgerId === null && messages.length > 0;

  // refs 用于跨异步回调读取最新值：流式回调、持久化定时器和卸载中止都不应依赖闭包快照。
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

  // 把最新会话/消息/配置同步到 ref，供 setTimeout、SSE 回调和卸载清理读取。
  React.useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  React.useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  React.useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // 守卫：摘要就绪且未开启/无配置时跳回“我的”，不在助手页渲染半成品。
  // 未开启或配置不完整时回到“我的”，由页面提示下一步。
  React.useEffect(() => {
    if (aiStatus !== 'ready') return;
    if (!aiEnabled || !hasConfig) router.replace('/user/profile?ai=disabled');
  }, [aiStatus, aiEnabled, hasConfig, router]);

  // 首次进入：并行读取配置和会话列表；有最近会话时恢复其消息，否则保持空状态等待第一条消息。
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
        // 数据读取开启时优先恢复最近的账本会话；最新的是第七期通用会话则先进入新的空账本会话。
        const latest = (record?.dataAccessEnabled ?? false)
          ? (sessionList.find((item) => item.ledgerId) ?? null)
          : (sessionList[0] ?? null);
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

  // 卸载清理：中止进行中的生成并取消未执行的持久化定时器；已生成内容会在 runGeneration 的 finally 落库。
  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    };
  }, []);

  // 自动跟随：只有用户仍停留在底部附近时才滚动，避免打断向上翻阅。
  React.useEffect(() => {
    if (!autoFollowRef.current) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages]);

  // 键盘弹出后可视区变矮，跟随一次到底部，保证输入区与新消息都不被遮挡。
  React.useEffect(() => {
    if (keyboardInset === 0 || !autoFollowRef.current) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [keyboardInset]);

  // 关闭账本数据读取时中止正在进行的生成/工具调用，保留已生成内容。
  React.useEffect(() => {
    if (dataAccessEnabled) return;
    abortRef.current?.abort();
  }, [dataAccessEnabled]);

/**
 * 立即把会话和全部消息写入 IndexedDB。
 * 流式过程中按 1s 节流调用；结束、停止、中断和卸载时强制调用一次。写入失败只提示，不阻断当前对话。
 */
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
            errorTitle: message.error?.title ?? null,
            errorMessage: message.error?.message ?? null,
            errorKind: message.error?.kind ?? null,
            citations: message.citations,
            toolSummary: message.toolSummary,
            dataAsOf: message.dataAsOf,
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

/**
 * 节流持久化：1s 内多次 delta 只写一次，避免每个分片都重写整段会话。
 */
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

/**
 * 执行一轮生成：插入助手占位消息、请求 SSE、追加内容并在结束后落库。
 * 区分完成、用户停止、生成中断和失败四种终态；错误通过 mapAiError 展示，不自动重试。
 */
  const runGeneration = React.useCallback(
    async (context: ChatMessage[], sessionRecord: AiSessionRecord): Promise<void> => {
      const currentSettings = settingsRef.current;
      if (!currentSettings) return;

      // 空内容的助手消息（失败/停止占位）不能发给后端：后端要求每条消息至少 1 个字符。
      const requestContext = context.filter((message) => message.content.trim().length > 0);
      if (
        requestContext.length === 0 ||
        requestContext[requestContext.length - 1]?.role !== 'user'
      ) {
        setError(mapAiError({ code: 40074 }));
        return;
      }

      const assistantId = createAiMessageId();
      const assistant: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        status: 'streaming',
        model: currentSettings.model,
        createdAt: new Date().toISOString(),
        error: null,
        citations: null,
        toolSummary: null,
        dataAsOf: null,
        toolProgress: null,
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
      let toolSummary: string[] = [];
      let citations: AiCitation[] | null = null;
      let dataAsOf: string | null = null;
      const aiState = useAiStore.getState();
      const dataMode = aiState.dataAccessEnabled && Boolean(sessionRecord.ledgerId);

      const contextResult = buildChatContext(
        requestContext.map((message) => ({ role: message.role, content: message.content })),
      );
      setOmitted(contextResult.omittedCount > 0);

      try {
        await streamAiChat(
          {
            baseUrl: currentSettings.baseUrl,
            apiKey: currentSettings.apiKey,
            model: currentSettings.model,
            messages: contextResult.messages,
            // 账本模式必须同时携带 dataAccess 和 ledgerId；通用模式完全不带这三个字段。
            ...(dataMode && sessionRecord.ledgerId
              ? {
                  dataAccess: true,
                  ledgerId: sessionRecord.ledgerId,
                  includeNotes: aiState.includeNotes,
                }
              : {}),
          },
          {
            signal: controller.signal,
            onMeta: (meta) => {
              currentModel = meta.model;
              if (meta.ledger) setLedgerContext(meta.ledger);
            },
            onTool: (event) => {
              if (event.phase === 'done') {
                toolSummary = [...toolSummary, event.label].slice(-6);
              }
              setMessages((previous) =>
                previous.map((message) => {
                  if (message.id !== assistantId) return message;
                  const progress = [...(message.toolProgress ?? [])];
                  const last = progress[progress.length - 1];
                  if (event.phase === 'start') progress.push(event);
                  else if (last && last.phase === 'start') progress[progress.length - 1] = event;
                  else progress.push(event);
                  return { ...message, toolProgress: progress.slice(-3) };
                }),
              );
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
            onDone: (event) => {
              done = true;
              citations = event.citations ?? null;
              dataAsOf = event.dataAsOf ?? null;
              setMessages((previous) =>
                previous.map((message) =>
                  message.id === assistantId
                    ? { ...message, citations, dataAsOf, toolSummary }
                    : message,
                ),
              );
            },
            onErrorEvent: (event) => {
              if (event.code === 40311) setLedgerBlocked(true);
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
          if (cause.code === 40311) setLedgerBlocked(true);
          errorDisplay = mapAiError({
            code: cause.code,
            httpStatus: cause.status,
            detail: extractApiErrorDetail(cause.data),
          });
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
        if (emptyDone) {
          citations = null;
          dataAsOf = null;
          errorDisplay = mapAiError({ code: 50207 });
          setError(errorDisplay);
        }
        const status: AiMessageStatus = done && !emptyDone
          ? 'complete'
          : errorDisplay || emptyDone
            ? 'failed'
            : stoppedRef.current
              ? 'stopped'
              : 'interrupted';
        const finalMessages = baseMessages.map((message) =>
          message.id === assistantId
            ? {
                ...message,
                content,
                model: currentModel,
                status,
                error: errorDisplay
                  ? {
                      title: errorDisplay.title,
                      message: errorDisplay.message,
                      kind: errorDisplay.kind,
                    }
                  : null,
                citations,
                toolSummary: toolSummary.length > 0 ? toolSummary : null,
                dataAsOf,
                toolProgress: null,
              }
            : message,
        );
        setMessages(finalMessages);
        await persistNow(sessionRecord, finalMessages);
      }
    },
    [persistNow, schedulePersist],
  );

/**
 * 发送一条用户消息。
 * 先做输入/会话上限校验；没有会话时创建并落库；随后启动生成。生成中或未同意隐私说明时直接返回。
 */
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
    if (dataAccessEnabled) {
      if (ledgersQuery.isLoading) {
        setNotice('正在读取账本列表，请稍候');
        return;
      }
      if (!activeLedger || ledgerUnavailable || ledgerBlocked) {
        setError(mapAiError({ code: 40311 }));
        return;
      }
    }

    sendingRef.current = true;
    try {
      let sessionRecord = sessionRef.current;
      // 数据模式开启后，旧通用会话不能继续查询账本；发送时改绑到新的账本会话。
      if (dataAccessEnabled && sessionRecord && !sessionRecord.ledgerId) {
        sessionRecord = null;
        setSession(null);
      }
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
          ledgerId: dataAccessEnabled ? activeLedger?.id ?? null : null,
          ledgerName: dataAccessEnabled ? activeLedger?.name ?? null : null,
          ledgerRole: dataAccessEnabled ? activeLedger?.memberRole ?? null : null,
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
        error: null,
        citations: null,
        toolSummary: null,
        dataAsOf: null,
        toolProgress: null,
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

  // 用户停止：只标记 stoppedRef 并中止请求，终态由 runGeneration 的 finally 统一落库。
  const handleStop = (): void => {
    stoppedRef.current = true;
    abortRef.current?.abort();
  };

/**
 * 重试最后一条助手消息。
 * 从失败消息之前重新取上下文，替换该条回复而不是追加新的用户消息。
 */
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

/**
 * 新建对话。
 * 当前会话非空时保留旧会话，创建新的空会话；达到 50 个上限时先确认并删除最早会话；空会话不重复创建。
 */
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
    setLedgerBlocked(false);
    setLedgerContext(null);
    if (dataAccessEnabled) {
      setPendingLedger(ledgers.find((item) => item.id === currentLedgerId) ?? null);
    }
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

/**
 * 打开历史会话：读取该会话消息并切换当前会话，同时关闭历史面板。
 */
  const handleSelectSession = async (target: AiSessionRecord): Promise<void> => {
    if (!userId) return;
    const targetLedger = target.ledgerId
      ? (ledgers.find((item) => item.id === target.ledgerId) ?? null)
      : null;

    // 已失去权限的账本不切换工作区，但历史仍允许只读查看。
    if (target.ledgerId && targetLedger && target.ledgerId !== currentLedgerId) {
      if (!window.confirm('该对话属于其他账本，继续将切换当前账本，确定吗？')) return;
      try {
        await switchLedger({ queryClient, ledgerId: target.ledgerId, currentLedgerId, setCurrentLedgerId });
      } catch {
        setError(mapAiError({ code: 40311 }));
        return;
      }
    }

    const records = await listAiMessages(userId, target.sessionId);
    setSession(target);
    setPendingLedger(targetLedger);
    setLedgerContext(null);
    setMessages(records.map(toChatMessage));
    setHistoryOpen(false);
    setError(null);
    setOmitted(false);
    setLedgerBlocked(Boolean(target.ledgerId) && targetLedger === null);
  };

/**
 * 删除单个会话；若删除的是当前会话，同时清空页面消息并回到空状态。
 */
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

/**
 * 清空全部本地会话与消息；配置、开关和同意记录不受影响。
 */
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

/**
 * 修改用户消息并从该位置重新生成。
 *
 * 会删除这条消息之后的全部对话（用户已确认），再以新文本作为最后一条 user 消息请求模型。
 * 只删除本地后续消息，不删除会话本身。
 */
  const handleEditMessage = async (text: string): Promise<void> => {
    const target = editTarget;
    const sessionRecord = sessionRef.current;
    if (!target || !sessionRecord || !userId || streaming) return;

    const current = messagesRef.current;
    const index = current.findIndex((message) => message.id === target.id);
    if (index < 0) return;

    const laterCount = current.length - index - 1;
    if (laterCount > 0 && !window.confirm('修改并重新发送会删除这条消息之后的对话，确定吗？')) {
      return;
    }

    const updated: ChatMessage = {
      ...current[index]!,
      content: text,
      status: 'complete',
      error: null,
    };
    const context = [...current.slice(0, index), updated];

    try {
      // 旧用户消息和新回复都会重新写入，先清掉从该位置开始的旧记录。
      await deleteAiMessagesFrom(userId, sessionRecord.sessionId, index + 1);
    } catch {
      setStorageFailed(true);
    }

    setEditTarget(null);
    setError(null);
    setMessages(context);
    await runGeneration(context, sessionRecord);
  };

/**
 * 重新生成某条助手回答。
 *
 * 删除该回答及其后的全部对话（用户已确认），以回答之前的上下文重新请求；
 * 最后一个 user 消息必须存在，否则不发起请求。
 */
  const handleRegenerate = async (target: ChatMessage): Promise<void> => {
    const sessionRecord = sessionRef.current;
    if (!target || !sessionRecord || !userId || streaming) return;

    const current = messagesRef.current;
    const index = current.findIndex((message) => message.id === target.id);
    if (index < 0) return;

    const laterCount = current.length - index - 1;
    if (laterCount > 0 && !window.confirm('重新生成会删除该回答之后的对话，确定吗？')) return;

    const context = current.slice(0, index);
    if (context.length === 0 || context[context.length - 1]?.role !== 'user') return;

    try {
      await deleteAiMessagesFrom(userId, sessionRecord.sessionId, index + 1);
    } catch {
      setStorageFailed(true);
    }

    setError(null);
    setMessages(context);
    await runGeneration(context, sessionRecord);
  };

/** 长按/右键打开操作浮层，记录消息和气泡在视口中的位置。 */
  const handleOpenActions = (message: ChatMessage, anchor: PopoverAnchor): void => {
    setActionTarget(message);
    setActionAnchor(anchor);
  };

  const closeActions = (): void => {
    setActionTarget(null);
    setActionAnchor(null);
  };

/** 长按/右键打开操作浮层后的复制动作；不改变会话内容。 */
  const handleActionCopy = async (): Promise<void> => {
    if (actionTarget) await copyText(actionTarget.content);
  };

/**
 * 保存隐私同意并刷新摘要。
 * 同意记录按 userId + 说明版本保存，广播给其他标签页；保存失败时保持未同意状态。
 */
  const handleAgree = async (): Promise<void> => {
    if (!userId) return;
    setConsentBusy(true);
    try {
      await saveAiConsent({
        userId,
        version: AI_CONSENT_VERSION,
        agreedAt: new Date().toISOString(),
      });
      setSummary(await loadAiSummary(userId, AI_CONSENT_VERSION, AI_LEDGER_CONSENT_VERSION));
      notifyAiChanged(userId, 'consent-changed');
      setConsentDismissed(false);
    } catch {
      setStorageFailed(true);
    } finally {
      setConsentBusy(false);
    }
  };

/** 选择账本：非空对话先确认，确认后保存旧会话并开始绑定新账本的新对话。 */
  const handleSelectLedger = async (ledger: LedgerSummary): Promise<void> => {
    if (streaming) return;
    if (ledger.id === activeLedgerId) {
      // 同一账本重新选择时清除上一次 40311 的锁定，便于权限恢复后继续。
      setLedgerBlocked(false);
      setLedgerPickerOpen(false);
      return;
    }
    if (messagesRef.current.length > 0) {
      const confirmed = window.confirm(
        '切换账本将开始新对话，当前对话会保留在历史中。确定继续吗？',
      );
      if (!confirmed) return;
    }
    try {
      await switchLedger({
        queryClient,
        ledgerId: ledger.id,
        currentLedgerId,
        setCurrentLedgerId,
      });
    } catch {
      setError(mapAiError({ code: 40311 }));
      return;
    }
    setPendingLedger(ledger);
    setSession(null);
    setMessages([]);
    setInput('');
    setError(null);
    setLedgerContext(null);
    setOmitted(false);
    setLedgerBlocked(false);
    setLedgerPickerOpen(false);
  };

/** 点击引用：先确保工作区账本与引用一致，再带 filters/billId 跳到账本页。 */
  const handleCitationClick = async (citation: AiCitation): Promise<void> => {
    if (!userId) return;
    if (citation.ledgerId !== currentLedgerId) {
      try {
        await switchLedger({
          queryClient,
          ledgerId: citation.ledgerId,
          currentLedgerId,
          setCurrentLedgerId,
        });
      } catch {
        setError(mapAiError({ code: 40311 }));
        return;
      }
    }
    router.push(buildCitationUrl(citation));
  };

  // 记录用户是否仍跟随底部；距离底部超过阈值时显示“回到底部”按钮。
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

  // 摘要或本机配置尚未就绪时先展示加载态，避免先渲染空对话再跳转。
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
  const ledgerDisplayName = ledgerContext?.name ?? activeLedger?.name ?? session?.ledgerName ?? null;
  const ledgerRole = ledgerContext?.role ?? activeLedger?.memberRole ?? session?.ledgerRole ?? null;
  // 首次进入或版本升级时自动展示隐私说明；“暂不使用”只在本次页面会话内收起。
  const consentOpen = aiEnabled && !consentAgreed && !consentDismissed;

  const ledgerAttention =
    dataAccessEnabled &&
    (!activeLedger || ledgerUnavailable || ledgerBlocked || generalSessionBlocked || workspaceMismatch);
  const disabledReason = !isOnline
    ? '当前离线，联网后可发送'
    : !consentAgreed
      ? '请先阅读并同意隐私说明'
      : !settings
        ? '正在读取配置'
        : ledgerUnavailable || ledgerBlocked
          ? '当前账本不可用，请选择其他账本'
          : generalSessionBlocked
            ? '该对话为通用对话，请新建账本对话后继续'
            : workspaceMismatch
              ? '工作区已切换，请开始新的账本对话'
              : dataAccessEnabled && !activeLedger
                ? '没有可用账本，请先创建或加入账本'
                : null;
  const composerDisabled =
    !consentAgreed || !isOnline || !settings || streaming || ledgerAttention;

  // 主体为三段式：固定顶部、可滚动消息区、固定输入区；高度已扣除底栏/顶部导航。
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
          {dataAccessEnabled ? (
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLedgerPickerOpen(true)}
                className="flex min-w-0 items-center gap-1 rounded-md bg-app-card-subtle px-1.5 py-0.5 text-xs font-medium text-text-main"
                aria-label="切换账本"
              >
                <span className="truncate">{ledgerDisplayName ?? '选择账本'}</span>
                <ChevronDown size={12} className="shrink-0" aria-hidden="true" />
              </button>
              {ledgerRole && (
                <span className="shrink-0 text-[11px] text-text-tertiary">
                  {ledgerRoleLabel(ledgerRole)} · 只读
                </span>
              )}
            </div>
          ) : (
            <p className="mt-0.5 flex items-center gap-1.5 text-[11px]">
              <span className="text-text-tertiary">通用对话</span>
              <button
                type="button"
                onClick={() => router.push('/user/assistant/settings')}
                className="font-medium text-primary"
              >
                开启账本问答
              </button>
            </p>
          )}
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

      {/* 离线、存储失败、未同意和会话超长等状态都在消息区上方常驻提示。 */}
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
      {(ledgerUnavailable || ledgerBlocked) && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">
          <span>当前账本不可用或已失去访问权限，只能查看历史。</span>
          <button
            type="button"
            className="shrink-0 font-medium text-primary"
            onClick={() => setLedgerPickerOpen(true)}
          >
            选择账本
          </button>
        </div>
      )}
      {workspaceMismatch && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
          <span>当前工作区已切换，该对话仍绑定原账本。</span>
          <button
            type="button"
            className="shrink-0 font-medium text-primary"
            onClick={() => void handleNewChat()}
          >
            开始新对话
          </button>
        </div>
      )}
      {generalSessionBlocked && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
          <span>该对话为通用对话，不能直接查询账本。</span>
          <button
            type="button"
            className="shrink-0 font-medium text-primary"
            onClick={() => void handleNewChat()}
          >
            新建账本对话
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

      {/* 消息区是唯一滚动容器；空状态、建议问题、消息与省略提示都在这里。 */}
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
              {dataAccessEnabled
                ? `已连接 ${modelName}。可以询问「${ledgerDisplayName ?? '当前账本'}」的收支、分类、趋势和明细，回答只读。`
                : `已连接 ${modelName}。当前为通用对话；开启账本数据问答后可查询当前账本。`}
            </p>
            {!dataAccessEnabled && (
              <button
                type="button"
                onClick={() => router.push('/user/assistant/settings')}
                className="text-xs font-medium text-primary"
              >
                去设置开启账本数据问答
              </button>
            )}
            <div className="flex w-full max-w-sm flex-col gap-2">
              {(dataAccessEnabled ? LEDGER_SUGGESTIONS : SUGGESTIONS).map((suggestion) => (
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
          messages.map((message) => (
            <AiMessageBubble
              key={message.id}
              message={message}
              isLast={message.id === messages[messages.length - 1]?.id}
              streaming={streaming}
              onOpenActions={handleOpenActions}
              onRetry={handleRetry}
              onCitationClick={(citation) => void handleCitationClick(citation)}
            />
          ))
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

        {/* 生成失败的错误卡片放在输入区上方，保留重试入口，不替换已生成内容。 */}
        {error && (
          <div role="alert" className="mb-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <p className="font-semibold">{error.title}</p>
            <p className="mt-0.5">{error.message}</p>
            {error.kind === 'session-expired' ? (
              <button
                type="button"
                className="mt-1 font-medium text-primary"
                onClick={() => notifyUserSessionExpired()}
              >
                重新登录
              </button>
            ) : error.kind === 'ledger-unavailable' ? (
              <button
                type="button"
                className="mt-1 font-medium text-primary"
                onClick={() => setLedgerPickerOpen(true)}
              >
                选择其他账本
              </button>
            ) : error.kind === 'model-tools-unsupported' ? (
              <button
                type="button"
                className="mt-1 font-medium text-primary"
                onClick={() => router.push('/user/assistant/settings')}
              >
                去设置更换模型
              </button>
            ) : error.retryable ? (
              <button type="button" className="mt-1 font-medium text-primary" onClick={handleRetry}>
                重试
              </button>
            ) : null}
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

      {actionTarget && actionAnchor && (
        <AiMessageActionPopover
          anchor={actionAnchor}
          role={actionTarget.role}
          streaming={streaming}
          onClose={closeActions}
          onCopy={() => void handleActionCopy()}
          onSelectText={() => {
            const target = actionTarget;
            closeActions();
            if (target) setSelectionTarget(target);
          }}
          onEdit={() => {
            const target = actionTarget;
            closeActions();
            if (target) setEditTarget(target);
          }}
          onRegenerate={() => {
            const target = actionTarget;
            closeActions();
            if (target) void handleRegenerate(target);
          }}
        />
      )}
      <AiLedgerPicker
        open={ledgerPickerOpen}
        ledgers={ledgers}
        currentLedgerId={activeLedgerId ?? currentLedgerId}
        onOpenChange={setLedgerPickerOpen}
        onSelect={(ledger) => void handleSelectLedger(ledger)}
      />
      <AiTextSelectionSheet
        open={selectionTarget !== null}
        text={selectionTarget?.content ?? ''}
        onClose={() => setSelectionTarget(null)}
      />
      {editTarget && (
        <AiEditMessageSheet
          key={editTarget.id}
          open
          initialText={editTarget.content}
          busy={streaming}
          onClose={() => setEditTarget(null)}
          onSubmit={(text) => void handleEditMessage(text)}
        />
      )}
    </div>
  );
}
