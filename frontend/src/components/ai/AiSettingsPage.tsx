'use client';

import * as React from 'react';
import { CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { SecondaryLayout } from '@/components/layout/SecondaryLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BottomSheet, SHEET_BODY_SCROLL, SHEET_FOOTER } from '@/components/ui/bottom-sheet';
import { ApiKeyField } from '@/components/ai/ApiKeyField';
import { AiLedgerConsentSheet } from '@/components/ai/AiLedgerConsentSheet';
import { ModelPicker } from '@/components/ai/ModelPicker';
import { fetchAiModels, testAiConnection } from '@/lib/api/ai-api';
import { ApiRequestError } from '@/lib/api/errors';
import {
  extractApiErrorDetail,
  mapAiError,
  type AiErrorDisplay,
} from '@/lib/ai/ai-error';
import { normalizeBaseUrl, previewModelsUrl, type BaseUrlErrorCode } from '@/lib/ai/normalize-base-url';
import {
  AI_CONSENT_VERSION,
  AI_LEDGER_CONSENT_VERSION,
  hasValidLedgerConsent,
} from '@/lib/ai/consent';
import { notifyAiChanged } from '@/lib/ai/ai-sync';
import {
  clearAiDeviceData,
  getAiConsent,
  getAiSettings,
  loadAiSummary,
  saveAiConsent,
  saveAiSettings,
} from '@/lib/offline/ai-storage';
import type { AiConsentRecord, AiSettingsRecord } from '@/lib/offline/ai-storage-types';
import { useAiStore } from '@/store/aiStore';
import { useUserAuthStore } from '@/store/userAuthStore';
import { cn } from '@/lib/utils';

// 设置页当前正在执行的操作；非空时禁用所有输入，避免测试/保存期间改字段。
type BusyKind = 'models' | 'test' | 'save' | null;

/**
 * 把地址校验错误码翻译成字段下方的中文提示。
 * 只做展示映射，真正的地址归一仍由 normalizeBaseUrl 负责。
 */
function baseUrlErrorMessage(code: BaseUrlErrorCode): string {
  switch (code) {
    case 'EMPTY':
    case 'INVALID_URL':
      return '请输入完整的绝对 URL，例如 https://api.example.com/v1';
    case 'INSECURE_PROTOCOL':
      return '仅支持 HTTPS 地址（开发环境可使用本机 http）';
    case 'CREDENTIALS':
      return '地址不能包含账号或密码';
    case 'QUERY_OR_HASH':
      return '地址不能包含查询参数或片段';
    default:
      return '接口地址无效';
  }
}

/**
 * AI 助手设置页。
 * 负责表单校验、模型获取、测试连接、保存生效配置、启停开关和删除配置；
 * 配置与 Key 只写本机 IndexedDB，页面不把它们放进全局状态。
 */
export function AiSettingsPage(): React.JSX.Element {
  const userId = useUserAuthStore((state) => state.currentUser?.id ?? null);
  const setSummary = useAiStore((state) => state.setSummary);

  // settings 是“已保存的生效配置”；apiKey 输入框留空时沿用 settings.apiKey。
  const [settings, setSettings] = React.useState<AiSettingsRecord | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [baseUrl, setBaseUrl] = React.useState('');
  const [apiKey, setApiKey] = React.useState('');
  const [model, setModel] = React.useState('');
  const [models, setModels] = React.useState<string[]>([]);
  const [manualMode, setManualMode] = React.useState(false);
  const [enabled, setEnabled] = React.useState(false);
  const [dataAccessEnabled, setDataAccessEnabled] = React.useState(false);
  const [includeNotes, setIncludeNotes] = React.useState(false);
  const [consent, setConsent] = React.useState<AiConsentRecord | null>(null);
  const [ledgerConsentOpen, setLedgerConsentOpen] = React.useState(false);
  const [ledgerConsentBusy, setLedgerConsentBusy] = React.useState(false);
  const [busy, setBusy] = React.useState<BusyKind>(null);
  const [errors, setErrors] = React.useState<{
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }>({});
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<AiErrorDisplay | null>(null);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleteHistory, setDeleteHistory] = React.useState(true);
  const [deleteBusy, setDeleteBusy] = React.useState(false);

  // 首次进入：读取本机配置并预填地址/模型；Key 只显示掩码，不回填到输入框。
  React.useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void Promise.all([getAiSettings(userId), getAiConsent(userId)])
      .then(([record, consentRecord]) => {
        if (cancelled) return;
        setSettings(record);
        setConsent(consentRecord);
        setBaseUrl(record?.baseUrl ?? '');
        setModel(record?.model ?? '');
        setEnabled(record?.enabled ?? false);
        setDataAccessEnabled(record?.dataAccessEnabled ?? false);
        setIncludeNotes(record?.includeNotes ?? false);
      })
      .catch(() => {
        if (!cancelled) setError(mapAiError({ kind: 'storage' }));
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

/**
 * 保存/删除/切换开关后刷新导航摘要。
 * 摘要不含 Key，只用于决定是否显示「助手」入口。
 */
  const refreshSummary = React.useCallback(async (): Promise<void> => {
    if (!userId) return;
    setSummary(await loadAiSummary(userId, AI_CONSENT_VERSION, AI_LEDGER_CONSENT_VERSION));
  }, [setSummary, userId]);

  // 新输入的 Key 优先；留空表示沿用已保存 Key，避免编辑其他字段时必须重新输入。
  /** 数据开关/备注开关只改本地生效配置，不触发模型连接测试。 */
  const saveSettingsPatch = async (patch: Partial<AiSettingsRecord>): Promise<boolean> => {
    if (!userId || !settings) return false;
    try {
      const record: AiSettingsRecord = { ...settings, ...patch };
      await saveAiSettings(record);
      setSettings(record);
      await refreshSummary();
      notifyAiChanged(userId);
      return true;
    } catch {
      setError(mapAiError({ kind: 'storage' }));
      return false;
    }
  };

  const handleToggleDataAccess = async (): Promise<void> => {
    if (!dataAccessEnabled && !settings?.enabled) {
      setNotice('请先开启 AI 助手并完成配置');
      return;
    }
    if (!dataAccessEnabled) {
      if (!hasValidLedgerConsent(consent)) {
        setLedgerConsentOpen(true);
        return;
      }
      if (await saveSettingsPatch({ dataAccessEnabled: true })) {
        setDataAccessEnabled(true);
        setNotice('已开启账本数据读取');
      }
      return;
    }
    if (await saveSettingsPatch({ dataAccessEnabled: false, includeNotes: false })) {
      setDataAccessEnabled(false);
      setIncludeNotes(false);
      setNotice('已关闭账本数据读取，后续按通用对话处理');
    }
  };

  const handleAgreeLedgerConsent = async (): Promise<void> => {
    if (!userId) return;
    setLedgerConsentBusy(true);
    try {
      const now = new Date().toISOString();
      const next: AiConsentRecord = {
        userId,
        version: consent?.version ?? AI_CONSENT_VERSION,
        agreedAt: consent?.agreedAt ?? now,
        ledgerVersion: AI_LEDGER_CONSENT_VERSION,
        ledgerAgreedAt: now,
      };
      await saveAiConsent(next);
      setConsent(next);
      setLedgerConsentOpen(false);
      const saved = await saveSettingsPatch({ dataAccessEnabled: true });
      if (saved) {
        setDataAccessEnabled(true);
        setNotice('已同意并开启账本数据读取');
      }
    } catch {
      setError(mapAiError({ kind: 'storage' }));
    } finally {
      setLedgerConsentBusy(false);
    }
  };

  const handleToggleNotes = async (): Promise<void> => {
    if (!dataAccessEnabled) return;
    const next = !includeNotes;
    if (await saveSettingsPatch({ includeNotes: next })) {
      setIncludeNotes(next);
      setNotice(next ? '后续消息允许读取账单备注' : '后续消息不读取账单备注');
    }
  };

  const effectiveKey = apiKey.trim().length > 0 ? apiKey.trim() : (settings?.apiKey ?? '');
  const preview = normalizeBaseUrl(baseUrl);
  const staleModel =
    model.trim().length > 0 && models.length > 0 && !models.includes(model.trim());

/**
 * 把 Axios 业务错误或网络异常转成可展示的错误信息。
 * 不向页面透出原始请求头、堆栈或 Key。
 */
  const handleApiError = (cause: unknown): void => {
    if (cause instanceof ApiRequestError) {
      setError(
        mapAiError({
          code: cause.code,
          httpStatus: cause.status,
          detail: extractApiErrorDetail(cause.data),
        }),
      );
      return;
    }
    setError(mapAiError({ kind: 'network' }));
  };

  // 获取模型只需要地址和 Key；测试连接/保存才要求模型。
/**
 * 校验地址、Key 和模型。
 * 获取模型只要求地址与 Key；测试连接/保存还要求模型，返回归一后的地址供请求使用。
 */
  const validate = (requireModel: boolean): { baseUrl: string; model: string } | null => {
    const nextErrors: typeof errors = {};
    const normalized = normalizeBaseUrl(baseUrl);
    if (!normalized.ok) nextErrors.baseUrl = baseUrlErrorMessage(normalized.code);
    if (effectiveKey.length === 0) nextErrors.apiKey = '请输入 API Key';
    const trimmedModel = model.trim();
    if (requireModel && trimmedModel.length === 0) nextErrors.model = '请选择或输入模型';
    setErrors(nextErrors);
    if (!normalized.ok || Object.keys(nextErrors).length > 0) return null;
    return { baseUrl: normalized.baseUrl, model: trimmedModel };
  };

/**
 * 获取模型列表。
 * 使用当前表单值而不是已保存配置；成功后回填服务端归一化地址，只有一个模型时自动选中。
 */
  const handleFetchModels = async (): Promise<void> => {
    const valid = validate(false);
    if (!valid || !userId) return;
    setBusy('models');
    setError(null);
    setNotice(null);
    try {
      const response = await fetchAiModels({
        baseUrl: valid.baseUrl,
        apiKey: effectiveKey,
      });
      setBaseUrl(response.baseUrl);
      setModels(response.models);
      setManualMode(response.models.length === 0);
      if (response.models.length === 1 && response.models[0]) {
        setModel(response.models[0]);
      }
      setNotice(
        response.models.length === 0
          ? '服务未返回模型，可手动输入模型名称'
          : `已获取 ${response.models.length} 个模型`,
      );
    } catch (cause) {
      handleApiError(cause);
    } finally {
      setBusy(null);
    }
  };

/**
 * 测试连接；saveAfterTest=true 时测试成功后立即写入生效配置。
 * 失败保留表单和旧配置，不把失败的新配置写入本机。
 */
  const handleTest = async (saveAfterTest: boolean): Promise<void> => {
    const valid = validate(true);
    if (!valid || !userId) return;
    setBusy(saveAfterTest ? 'save' : 'test');
    setError(null);
    setNotice(null);
    try {
      const result = await testAiConnection({
        baseUrl: valid.baseUrl,
        apiKey: effectiveKey,
        model: valid.model,
      });
      setBaseUrl(result.baseUrl);
      setModel(result.model);

      if (!saveAfterTest) {
        setNotice(`连接成功 · ${result.model}`);
        return;
      }

      const now = new Date().toISOString();
      const record: AiSettingsRecord = {
        userId,
        baseUrl: result.baseUrl,
        model: result.model,
        apiKey: effectiveKey,
        enabled: settings?.enabled ?? false,
        lastTestedAt: now,
        savedAt: now,
      };
      await saveAiSettings(record);
      setSettings(record);
      setEnabled(record.enabled);
      setApiKey('');
      setNotice('配置已保存');
      await refreshSummary();
      notifyAiChanged(userId);
    } catch (cause) {
      handleApiError(cause);
    } finally {
      setBusy(null);
    }
  };

/**
 * 切换启用开关。
 * 只有存在生效配置（即最近一次保存并测试成功）时才允许打开；切换后广播给其他标签页。
 */
  const handleToggleEnabled = async (): Promise<void> => {
    if (!userId) return;
    if (!settings) {
      setNotice('请先保存并测试配置，再开启 AI 助手');
      return;
    }
    const nextEnabled = !enabled;
    setError(null);
    setNotice(null);
    try {
      const record: AiSettingsRecord = { ...settings, enabled: nextEnabled };
      await saveAiSettings(record);
      setSettings(record);
      setEnabled(nextEnabled);
      await refreshSummary();
      notifyAiChanged(userId);
    } catch {
      setError(mapAiError({ kind: 'storage' }));
    }
  };

/**
 * 删除配置：清除地址、Key、模型和启用状态。
 * 按用户勾选决定是否同时删除本地对话历史；同意记录保留。
 */
  const handleDelete = async (): Promise<void> => {
    if (!userId) return;
    setDeleteBusy(true);
    try {
      await clearAiDeviceData(userId, { includeHistory: deleteHistory });
      setSettings(null);
      setBaseUrl('');
      setApiKey('');
      setModel('');
      setModels([]);
      setEnabled(false);
      setDeleteOpen(false);
      setDeleteHistory(true);
      setNotice('配置已删除');
      await refreshSummary();
      notifyAiChanged(userId);
    } catch {
      setError(mapAiError({ kind: 'storage' }));
    } finally {
      setDeleteBusy(false);
    }
  };

  const disabled = busy !== null;

  return (
    <SecondaryLayout title="AI 助手" subtitle="我的设置" fallbackBackUrl="/user/profile">
      {/* 顶部开关卡：说明开启后的导航变化，未保存配置时不可操作。 */}
      <div className="mx-auto max-w-md space-y-4">
        <section className="rounded-2xl border border-app-border bg-app-card p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-text-main">启用 AI 助手</p>
              <p className="mt-0.5 text-xs text-text-tertiary">
                开启后底部导航显示「助手」入口
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="启用 AI 助手"
              onClick={() => void handleToggleEnabled()}
              disabled={!loaded || !settings}
              className={cn(
                'relative h-6 w-11 shrink-0 rounded-full transition-colors',
                enabled ? 'bg-primary' : 'bg-app-border',
                !settings ? 'opacity-50' : undefined,
              )}
            >
              <span
                className={cn(
                  'absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform',
                  enabled ? 'left-[22px]' : 'left-0.5',
                )}
              />
            </button>
          </div>
          {!loaded && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-text-muted">
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              正在读取本机配置
            </p>
          )}
        </section>

        {/* 配置表单：地址 → Key → 模型，顺序与用户配置心智一致。 */}
        <section className="space-y-4 rounded-2xl border border-app-border bg-app-card p-4">
          <div className="space-y-1.5">
            <label htmlFor="ai-base-url" className="text-sm font-medium text-text-main">
              接口地址（Base URL）
            </label>
            <Input
              id="ai-base-url"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://api.example.com/v1"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              error={errors.baseUrl}
            />
            <p className="text-xs text-text-tertiary">例如 OpenAI、DeepSeek 或兼容网关</p>
            {preview.ok && (
              <p className="break-all text-xs text-text-muted">
                实际请求：{previewModelsUrl(preview.baseUrl)}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium text-text-main">API Key</p>
            <ApiKeyField
              value={apiKey}
              onChange={setApiKey}
              savedKey={settings?.apiKey ?? null}
              error={errors.apiKey}
              disabled={disabled}
            />
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium text-text-main">模型</p>
            <ModelPicker
              models={models}
              value={model}
              onChange={setModel}
              manualMode={manualMode}
              onManualModeChange={setManualMode}
              disabled={disabled}
              stale={staleModel}
              error={errors.model}
            />
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => void handleFetchModels()}
              disabled={disabled}
              isLoading={busy === 'models'}
              loadingText="正在获取模型"
            >
              获取模型
            </Button>
          </div>
        </section>

        {/* 成功提示与错误卡片都放在表单下方、操作按钮上方，失败时保留上下文。 */}
        <section className="space-y-4 rounded-2xl border border-app-border bg-app-card p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text-main">允许 AI 读取账本数据</p>
              <p className="mt-0.5 text-xs text-text-tertiary">
                开启后可询问当前账本收支、分类、趋势和明细
              </p>
              {dataAccessEnabled && (
                <p className="mt-1 text-xs text-amber-700">
                  账本数据问答需要模型支持工具调用
                </p>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={dataAccessEnabled}
              aria-label="允许 AI 读取账本数据"
              onClick={() => void handleToggleDataAccess()}
              disabled={!loaded || !settings || (!settings.enabled && !dataAccessEnabled)}
              className={cn(
                'relative h-6 w-11 shrink-0 rounded-full transition-colors',
                dataAccessEnabled ? 'bg-primary' : 'bg-app-border',
                !settings?.enabled ? 'opacity-50' : undefined,
              )}
            >
              <span
                className={cn(
                  'absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform',
                  dataAccessEnabled ? 'left-[22px]' : 'left-0.5',
                )}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-app-divider pt-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text-main">允许 AI 读取账单备注</p>
              <p className="mt-0.5 text-xs text-text-tertiary">
                关闭时备注不进入检索，也不按备注匹配
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={includeNotes}
              aria-label="允许 AI 读取账单备注"
              onClick={() => void handleToggleNotes()}
              disabled={!dataAccessEnabled}
              className={cn(
                'relative h-6 w-11 shrink-0 rounded-full transition-colors',
                includeNotes ? 'bg-primary' : 'bg-app-border',
                !dataAccessEnabled ? 'opacity-50' : undefined,
              )}
            >
              <span
                className={cn(
                  'absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform',
                  includeNotes ? 'left-[22px]' : 'left-0.5',
                )}
              />
            </button>
          </div>
        </section>

        {notice && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          >
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <p className="font-semibold">{error.title}</p>
            <p className="mt-0.5">{error.message}</p>
            <p className="mt-1 text-xs text-rose-700">{error.action}</p>
          </div>
        )}

        <div className="space-y-2">
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => void handleTest(false)}
            disabled={disabled}
            isLoading={busy === 'test'}
            loadingText="正在测试连接"
          >
            测试连接
          </Button>
          <Button
            type="button"
            className="w-full"
            onClick={() => void handleTest(true)}
            disabled={disabled}
            isLoading={busy === 'save'}
            loadingText="正在保存并测试"
          >
            保存并测试
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="w-full text-rose-600 hover:text-rose-700"
            onClick={() => setDeleteOpen(true)}
            disabled={disabled || !settings}
          >
            <Trash2 size={15} aria-hidden="true" />
            删除配置
          </Button>
        </div>
      </div>

      {/* 删除确认：默认勾选删除历史，但允许只删配置、保留历史。 */}
      <AiLedgerConsentSheet
        open={ledgerConsentOpen}
        onAgree={() => void handleAgreeLedgerConsent()}
        onDecline={() => setLedgerConsentOpen(false)}
        busy={ledgerConsentBusy}
      />

      <BottomSheet open={deleteOpen} onOpenChange={setDeleteOpen} title="删除配置">
        <div className={SHEET_BODY_SCROLL}>
          <p className="text-sm text-text-main">
            将删除当前设备的接口地址、API Key、模型和启用状态，导航中的「助手」入口会隐藏。
          </p>
          <label className="mt-4 flex items-start gap-2 text-sm text-text-main">
            <input
              type="checkbox"
              checked={deleteHistory}
              onChange={(event) => setDeleteHistory(event.target.checked)}
              className="mt-0.5 size-4 rounded border-app-border"
            />
            <span>
              同时删除本地对话历史
              <span className="block text-xs text-text-tertiary">
                不勾选则保留历史，重新配置后仍可查看
              </span>
            </span>
          </label>
        </div>
        <div className={cn(SHEET_FOOTER, 'flex gap-2')}>
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={() => setDeleteOpen(false)}
            disabled={deleteBusy}
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="flex-1"
            onClick={() => void handleDelete()}
            isLoading={deleteBusy}
            loadingText="正在删除"
          >
            删除
          </Button>
        </div>
      </BottomSheet>
    </SecondaryLayout>
  );
}
