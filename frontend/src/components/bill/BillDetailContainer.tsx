'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError } from '@/lib/api/errors';
import type { AttachmentDraft, TransactionAttachmentSummary } from '@/lib/api/attachment-types';
import { deleteAttachment, getAttachmentAccessUrl } from '@/lib/api/attachment-api';
import { uploadAttachmentQueue } from '@/lib/bill/attachment-queue';
import {
  ATTACHMENT_ACCEPT,
  createAttachmentDraft,
  validateAttachmentFiles,
} from '@/lib/bill/attachment-validation';
import {
  deleteTransaction,
  getTransaction,
  updateTransaction,
} from '@/lib/api/transaction-api';
import { getLedgerMembers } from '@/lib/api/member-api';
import { getCategories } from '@/lib/api/category-api';
import { getAccounts } from '@/lib/api/account-api';
import { queryKeys, queryStaleTime } from '@/lib/query/query-config';
import { formatBillDateTime } from '@/lib/bill/timezone';
import {
  buildMemberDirectory,
  resolveDetailPermissions,
  toBillDetailView,
} from '@/lib/bill/bill-detail';
import {
  billFormFromTransaction,
  billFormFromTransactionForCopy,
  billFormReducer,
  type BillFormState,
} from '@/lib/bill/bill-form';
import { buildCategoryTree } from '@/lib/bill/category-tree';
import { parseAmountText } from '@/lib/bill/amount';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { useOfflineStore } from '@/store/offlineStore';
import { useUserAuthStore } from '@/store/userAuthStore';
import { BillDetailSheet, BillDeleteConfirm } from './BillDetailSheet';
import { BillFormBody } from './BillFormBody';
import { AccountPickerSheet } from './AccountPickerSheet';
import { PayerPickerSheet } from './PayerPickerSheet';
import { SheetTypeSegment } from './SheetTypeSegment';
import { X } from 'lucide-react';
import { useNoteSuggestions } from '@/lib/bill/use-note-suggestions';
import {
  attachmentCacheKey,
  deleteAttachmentCache,
  readAttachmentBlob,
  saveAttachmentBlob,
  saveAttachmentSummary,
} from '@/lib/offline/storage';

export interface BillDetailContainerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ledgerId: string;
  billId: string | null;
  memberRole: 'OWNER' | 'EDITOR' | 'VIEWER' | undefined;
  /** 删除成功后回调，用于列表滚动/提示 */
  onDeleted?: () => void;
  onCopy?: (form: BillFormState) => void;
  startEditing?: boolean;
  startDeleting?: boolean;
}

/**
 * 账单详情的状态容器。
 *
 * 只读态由 `BillDetailSheet` 渲染，编辑态复用记账抽屉的 `BillFormBody`：
 * 两者字段与校验完全一致，另写一套必然分叉。
 */
export function BillDetailContainer({
  open,
  onOpenChange,
  ledgerId,
  billId,
  memberRole,
  onDeleted,
  onCopy,
  startEditing = false,
  startDeleting = false,
}: BillDetailContainerProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const currentUser = useUserAuthStore((store) => store.currentUser);
  const isOnline = useOfflineStore((store) => store.isOnline);

  const [editing, setEditing] = React.useState(false);
  const [form, dispatch] = React.useReducer(billFormReducer, undefined, () =>
    billFormFromTransaction({
      type: 'EXPENSE',
      amountCents: 0,
      categoryId: null,
      occurredAt: new Date().toISOString(),
      accountId: null,
      title: null,
      note: null,
      payerId: null,
      clientRequestId: crypto.randomUUID(),
    }),
  );
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [accountPickerOpen, setAccountPickerOpen] = React.useState(false);
  const [payerPickerOpen, setPayerPickerOpen] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [conflict, setConflict] = React.useState(false);
  const [categoryError, setCategoryError] = React.useState(false);
  const [deletingAttachmentId, setDeletingAttachmentId] = React.useState<string | null>(null);
  const [attachmentError, setAttachmentError] = React.useState<string | null>(null);
  const [attachmentDrafts, setAttachmentDrafts] = React.useState<AttachmentDraft[]>([]);
  const [startedAction, setStartedAction] = React.useState<string | null>(null);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const attachmentInputRef = React.useRef<HTMLInputElement | null>(null);
  const attachmentObjectUrlsRef = React.useRef<Set<string>>(new Set());
  const detailOpenRef = React.useRef(open);
  const noteSuggestionsQuery = useNoteSuggestions({
    userId: currentUser?.id ?? null,
    ledgerId,
    type: form.type,
    categoryId: form.categoryId,
    isOnline,
    enabled: open && editing,
  });

  const clearAttachmentDrafts = React.useCallback((): void => {
    setAttachmentDrafts((drafts) => {
      if (drafts.length === 0) return drafts;
      drafts.forEach((draft) => URL.revokeObjectURL(draft.previewUrl));
      return [];
    });
  }, []);

  const leaveEdit = React.useCallback((): void => {
    setAttachmentError(null);
    clearAttachmentDrafts();
    setEditing(false);
  }, [clearAttachmentDrafts]);

  React.useEffect(() => {
    detailOpenRef.current = open;
  }, [open]);

  const revokeAttachmentObjectUrls = React.useCallback((): void => {
    for (const objectUrl of attachmentObjectUrlsRef.current) URL.revokeObjectURL(objectUrl);
    attachmentObjectUrlsRef.current.clear();
  }, []);

  // 详情不缓存：编辑后必须立刻看到新值。
  const detailQuery = useQuery({
    queryKey: queryKeys.transactions.detail(ledgerId, billId ?? ''),
    queryFn: () => getTransaction(ledgerId, billId ?? ''),
    staleTime: 0,
    enabled: open && Boolean(billId) && Boolean(ledgerId),
  });

  const membersQuery = useQuery({
    queryKey: queryKeys.members(ledgerId),
    queryFn: () => getLedgerMembers(ledgerId),
    staleTime: queryStaleTime.members,
    enabled: open && Boolean(ledgerId),
  });

  const categoriesQuery = useQuery({
    queryKey: queryKeys.categories(ledgerId),
    queryFn: () => getCategories(ledgerId, { pageSize: 100 }),
    staleTime: queryStaleTime.categories,
    enabled: open && editing,
  });

  const accountsQuery = useQuery({
    queryKey: queryKeys.accounts(ledgerId),
    queryFn: () => getAccounts(ledgerId, { pageSize: 100 }),
    staleTime: queryStaleTime.accounts,
    enabled: open && editing,
  });

  const bill = detailQuery.data;
  const attachments = bill?.attachments ?? [];

  React.useEffect(() => {
    if (!open) revokeAttachmentObjectUrls();
  }, [open, revokeAttachmentObjectUrls]);
  React.useEffect(() => revokeAttachmentObjectUrls, [revokeAttachmentObjectUrls]);
  const directory = React.useMemo(
    () => buildMemberDirectory(membersQuery.data?.items ?? []),
    [membersQuery.data],
  );
  const view = React.useMemo(
    () => (bill ? toBillDetailView(bill, directory, formatBillDateTime) : null),
    [bill, directory],
  );

  const permissions = React.useMemo(
    () =>
      bill
        ? resolveDetailPermissions(memberRole, bill, currentUser?.id ?? null)
        : { canCopy: false, canEdit: false, canDelete: false },
    [bill, memberRole, currentUser],
  );

  const categories = categoriesQuery.data?.items;
  const categoryNodes = React.useMemo(
    () => buildCategoryTree((categories ?? []).filter((item) => item.type === form.type)),
    [categories, form.type],
  );
  const accounts = accountsQuery.data?.items ?? [];
  const members = React.useMemo(
    () => membersQuery.data?.items.filter((member) => member.status === 'ACTIVE') ?? [],
    [membersQuery.data],
  );

  // 进入编辑态时用详情预填表单；关闭详情时退出编辑并清掉冲突提示。
  const [wasOpen, setWasOpen] = React.useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) {
      leaveEdit();
      setStartedAction(null);
      setConflict(false);
      setDeleteError(null);
      setCategoryError(false);
    }
  }

  const startEdit = React.useCallback((): void => {
    if (!bill) return;
    // 直接灌入一次完整状态：reset 只能带少数字段，无法预填金额/商家/备注。
    dispatch({ kind: 'hydrate', state: billFormFromTransaction(bill) });
    setConflict(false);
    setCategoryError(false);
    setAttachmentError(null);
    clearAttachmentDrafts();
    setEditing(true);
  }, [bill, clearAttachmentDrafts]);

  const copyBill = React.useCallback((): void => {
    if (!bill || !permissions.canCopy) return;
    onCopy?.(
      billFormFromTransactionForCopy(bill, {
        now: new Date(),
        currentUserId: currentUser?.id ?? null,
      }),
    );
  }, [bill, currentUser?.id, onCopy, permissions.canCopy]);

  const requestedAction = startEditing ? 'edit' : startDeleting ? 'delete' : 'view';
  const actionKey = bill ? `${bill.id}:${requestedAction}` : null;
  // 详情数据是异步到达的，使用渲染期状态切换保证列表按钮打开后直接进入目标流程，
  // 避免 effect 先渲染详情再同步改 state 造成一帧闪烁。
  if (open && actionKey && actionKey !== startedAction) {
    setStartedAction(actionKey);
    if (startEditing && !editing && permissions.canEdit) startEdit();
    if (startDeleting && !deleteOpen && permissions.canDelete) {
      setDeleteError(null);
      setDeleteOpen(true);
    }
  }

  const addAttachmentFiles = (fileList: FileList | null): void => {
    if (!fileList) return;
    const files = Array.from(fileList);
    const result = validateAttachmentFiles(files, attachments.length + attachmentDrafts.length);
    const nextDrafts = result.accepted.map(createAttachmentDraft);
    setAttachmentError(result.errors.length > 0 ? result.errors.join('；') : null);
    setAttachmentDrafts((drafts) => [...drafts, ...nextDrafts]);
    if (attachmentInputRef.current) attachmentInputRef.current.value = '';
  };

  const removeAttachmentDraft = (localId: string): void => {
    setAttachmentDrafts((drafts) => {
      const target = drafts.find((draft) => draft.localId === localId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return drafts.filter((draft) => draft.localId !== localId);
    });
  };

  const uploadDrafts = async (transactionId: string): Promise<boolean> => {
    const drafts = attachmentDrafts.filter((draft) => draft.status !== 'ATTACHED');
    if (drafts.length === 0) return true;
    let hasFailure = false;
    await uploadAttachmentQueue({
      ledgerId,
      transactionId,
      drafts,
      onProgress: (progress) => {
        if (progress.status === 'FAILED') hasFailure = true;
        setAttachmentDrafts((current) =>
          current.map((draft) =>
            draft.localId === progress.localId
              ? { ...draft, status: progress.status, error: progress.error }
              : draft,
          ),
        );
      },
    });
    return !hasFailure;
  };

  const retryAttachments = async (): Promise<void> => {
    if (!bill || form.submitting) return;
    dispatch({ kind: 'submitStart' });
    const attachmentsUploaded = await uploadDrafts(bill.id);
    if (attachmentsUploaded) {
      setAttachmentError(null);
      clearAttachmentDrafts();
      await queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all(ledgerId) });
      await detailQuery.refetch();
      dispatch({ kind: 'submitFailure', error: '' });
      setEditing(false);
      return;
    }
    setAttachmentError('图片仍未全部上传成功，请稍后重试');
    dispatch({ kind: 'submitFailure', error: '' });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!bill) throw new Error('账单不存在');
      return updateTransaction(ledgerId, bill.id, {
        version: bill.version,
        type: form.type,
        amountCents: parseAmountText(form.amountText).cents ?? 0,
        occurredAt: form.occurredAt,
        categoryId: form.categoryId ?? undefined,
        accountId: form.accountId,
        payerId: form.type === 'EXPENSE' ? form.payerId : null,
        title: form.title.trim() || null,
        note: form.note.trim() || null,
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: async () => {
      if (!bill) throw new Error('账单不存在');
      return deleteTransaction(ledgerId, bill.id, bill.version);
    },
  });

  const submitEdit = async (): Promise<void> => {
    if (form.submitting) return;
    const amount = parseAmountText(form.amountText);

    if (form.categoryId === null) {
      setCategoryError(true);
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      dispatch({ kind: 'submitFailure', error: '请选择分类' });
      return;
    }
    if (amount.cents === null) {
      dispatch({ kind: 'submitFailure', error: amount.error ?? '请输入金额' });
      return;
    }
    if (form.timeError) {
      dispatch({ kind: 'submitFailure', error: form.timeError });
      return;
    }

    dispatch({ kind: 'submitStart' });
    try {
      const savedBill = await saveMutation.mutateAsync();
      const attachmentsUploaded = await uploadDrafts(savedBill.id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all(ledgerId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.transactions.noteSuggestions(ledgerId) });
      await queryClient.invalidateQueries({ queryKey: ['ledger', ledgerId, 'statistics'] });
      await detailQuery.refetch();
      if (!attachmentsUploaded) {
        setAttachmentError('账单已保存，但部分图片上传失败，请稍后重试');
        dispatch({ kind: 'submitFailure', error: '' });
        return;
      }
      setAttachmentError(null);
      clearAttachmentDrafts();
      setEditing(false);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === 40922) {
        setConflict(true);
        leaveEdit();
        return;
      }
      const message =
        error instanceof ApiRequestError && error.code === 40321
          ? '当前成员没有编辑该账单的权限'
          : error instanceof ApiRequestError
            ? error.message
            : '保存失败，请检查网络后重试';
      dispatch({ kind: 'submitFailure', error: message });
    }
  };

  const confirmDelete = async (): Promise<void> => {
    setDeleteError(null);
    try {
      await removeMutation.mutateAsync();
      await queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all(ledgerId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.transactions.noteSuggestions(ledgerId) });
      await queryClient.invalidateQueries({ queryKey: ['ledger', ledgerId, 'statistics'] });
      setDeleteOpen(false);
      onOpenChange(false);
      onDeleted?.();
    } catch (error) {
      const message =
        error instanceof ApiRequestError && error.code === 40922
          ? '账单已被其他人修改，请刷新后重试'
          : error instanceof ApiRequestError && error.code === 40321
            ? '当前成员没有删除该账单的权限'
            : error instanceof ApiRequestError
              ? error.message
              : '删除失败，请检查网络后重试';
      setDeleteError(message);
    }
  };

  const refreshAttachmentUrl = React.useCallback(async (attachmentId: string): Promise<string> => {
    if (currentUser) {
      const cachedBlob = await readAttachmentBlob(currentUser.id, ledgerId, attachmentId).catch(() => null);
      if (cachedBlob) {
        const objectUrl = URL.createObjectURL(cachedBlob);
        if (!detailOpenRef.current) {
          URL.revokeObjectURL(objectUrl);
          throw new Error('账单详情已关闭');
        }
        attachmentObjectUrlsRef.current.add(objectUrl);
        return objectUrl;
      }
    }
    const result = await getAttachmentAccessUrl(ledgerId, attachmentId);
    const attachment = bill?.attachments?.find((item) => item.id === attachmentId);
    if (currentUser && attachment) {
      const response = await fetch(result.accessUrl, { credentials: 'omit' }).catch(() => null);
      if (response?.ok) {
        const blob = await response.blob();
        const now = new Date().toISOString();
        await saveAttachmentSummary({
          cacheKey: attachmentCacheKey(currentUser.id, ledgerId, attachment.id),
          userId: currentUser.id,
          ledgerId,
          attachmentId: attachment.id,
          transactionId: attachment.transactionId,
          status: attachment.status,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          originalName: attachment.originalName,
          createdAt: attachment.createdAt,
          cachedAt: now,
          lastAccessedAt: now,
          cacheState: 'CACHED',
        }).catch(() => undefined);
        await saveAttachmentBlob({
          cacheKey: attachmentCacheKey(currentUser.id, ledgerId, attachment.id),
          userId: currentUser.id,
          ledgerId,
          attachmentId: attachment.id,
          blob,
          mimeType: attachment.mimeType,
          sizeBytes: blob.size,
          lastAccessedAt: now,
          createdAt: now,
        }).catch(() => undefined);
        const objectUrl = URL.createObjectURL(blob);
        if (!detailOpenRef.current) {
          URL.revokeObjectURL(objectUrl);
          throw new Error('账单详情已关闭');
        }
        attachmentObjectUrlsRef.current.add(objectUrl);
        return objectUrl;
      }
    }
    return result.accessUrl;
  }, [bill, currentUser, ledgerId]);

  const removeAttachment = async (attachment: TransactionAttachmentSummary): Promise<void> => {
    if (!window.confirm('确定移除这张图片吗？')) return;
    setAttachmentError(null);
    setDeletingAttachmentId(attachment.id);
    try {
      await deleteAttachment(ledgerId, bill?.id ?? '', attachment.id);
      if (currentUser) await deleteAttachmentCache(currentUser.id, ledgerId, attachment.id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.transactions.detail(ledgerId, billId ?? '') });
      await queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all(ledgerId) });
    } catch (error) {
      setAttachmentError(
        error instanceof ApiRequestError ? error.message : '图片移除失败，请稍后重试',
      );
    } finally {
      setDeletingAttachmentId(null);
    }
  };

  const errorMessage =
    detailQuery.isError && !detailQuery.data
      ? detailQuery.error instanceof ApiRequestError
        ? detailQuery.error.code === 40421
          ? '账单不存在或已被删除'
          : detailQuery.error.message
        : '账单加载失败，请稍后重试'
      : null;

  return (
    <>
      <BillDetailSheet
        open={open && !editing}
        onOpenChange={onOpenChange}
        isLoading={detailQuery.isLoading}
        errorMessage={errorMessage}
        view={view}
        conflict={conflict}
        canEdit={permissions.canEdit}
        canCopy={permissions.canCopy}
        canDelete={permissions.canDelete}
        onCopy={copyBill}
        onEdit={startEdit}
        onDelete={() => {
          setDeleteError(null);
          setDeleteOpen(true);
        }}
        onReload={() => {
          setConflict(false);
          void detailQuery.refetch();
        }}
        onRetry={() => void detailQuery.refetch()}
        attachments={attachments}
        deletingAttachmentId={deletingAttachmentId}
        onDeleteAttachment={(attachment) => void removeAttachment(attachment)}
        onRefreshAttachmentUrl={refreshAttachmentUrl}
      />

      {attachmentError && open && !editing && (
        <p role="alert" className="fixed bottom-5 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-rose-600 px-4 py-2 text-xs text-white shadow-lg">
          {attachmentError}
        </p>
      )}

      <BottomSheet
        open={open && editing}
        onOpenChange={(next) => {
          if (!next) leaveEdit();
        }}
        variant="full"
        onBeforeClose={() => {
          if (form.isDirty && !form.submitting) {
            leaveEdit();
            return false;
          }
          return true;
        }}
      >
        <div className="shrink-0">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pt-3">
            <button
              type="button"
              aria-label="退出编辑"
              onClick={leaveEdit}
              className="flex size-9 shrink-0 items-center justify-center justify-self-start rounded-full bg-app-card-subtle text-text-muted active:scale-95"
            >
              <X size={18} />
            </button>
            <SheetTypeSegment
              value={form.type}
              onChange={(type) => dispatch({ kind: 'setType', type })}
            />
            <span className="min-w-0 justify-self-end truncate text-right text-xs text-text-muted">
              编辑账单
            </span>
          </div>
          {form.error && (
            <p className="mx-4 mb-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {form.error}
            </p>
          )}
          {attachmentError && (
            <p role="alert" className="mx-4 mb-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {attachmentError}
            </p>
          )}
        </div>

        <BillFormBody
          state={form}
          dispatch={dispatch}
          categoryNodes={categoryNodes}
          categories={categories ?? []}
          categoriesLoading={categoriesQuery.isPending && !categoriesQuery.data}
          categoriesError={categoriesQuery.isError && !categoriesQuery.data ? '分类加载失败' : null}
          onRetryCategories={() => void categoriesQuery.refetch()}
          categoryError={categoryError}
          onSelectCategory={(categoryId) => {
            setCategoryError(false);
            dispatch({ kind: 'setCategory', categoryId });
          }}
          accounts={accounts}
          onOpenAccountPicker={() => setAccountPickerOpen(true)}
          members={members}
          onOpenPayerPicker={() => setPayerPickerOpen(true)}
          isOnline={isOnline}
          scrollRef={scrollRef}
          primaryText="保存"
          onSubmit={() => void submitEdit()}
          attachmentDrafts={attachmentDrafts}
          existingAttachmentCount={attachments.length}
          onOpenAttachmentPicker={() => attachmentInputRef.current?.click()}
          onRemoveAttachment={removeAttachmentDraft}
          onRetryAttachments={() => void retryAttachments()}
          attachmentsDisabled={form.submitting}
          noteSuggestions={noteSuggestionsQuery.data?.items ?? []}
          noteSuggestionsCached={noteSuggestionsQuery.data?.source === 'cache'}
          submitDisabled={
            parseAmountText(form.amountText).cents === null || Boolean(form.timeError) || !isOnline
          }
        />
      </BottomSheet>

      <input
        ref={attachmentInputRef}
        type="file"
        accept={ATTACHMENT_ACCEPT}
        multiple
        className="hidden"
        onChange={(event) => addAttachmentFiles(event.target.files)}
      />

      <AccountPickerSheet
        open={accountPickerOpen}
        onOpenChange={setAccountPickerOpen}
        accounts={accounts}
        selectedId={form.accountId}
        onSelect={(accountId) => dispatch({ kind: 'setAccount', accountId })}
      />

      <PayerPickerSheet
        open={payerPickerOpen}
        onOpenChange={setPayerPickerOpen}
        ledgerId={ledgerId}
        members={members}
        selectedId={form.payerId}
        onSelect={(payerId) => dispatch({ kind: 'setPayer', payerId })}
      />

      <BillDeleteConfirm
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        amountText={view?.signedAmount ?? ''}
        typeLabel={view?.isExpense ? '支出' : '收入'}
        dateText={bill ? formatBillDateTime(bill.occurredAt) : ''}
        submitting={removeMutation.isPending}
        errorMessage={deleteError}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
