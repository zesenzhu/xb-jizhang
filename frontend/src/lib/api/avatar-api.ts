import { userClient } from './user-client';
import type { UserSummary } from './auth-types';
import type {
  CompletedUserAvatar,
  CompletedUserAvatarResponse,
  CreateUserAvatarUploadInput,
  UserAvatarProfileResponse,
  UserAvatarRemoveResponse,
  UserAvatarSize,
  UserAvatarUploadSession,
  UserAvatarUploadSessionResponse,
} from './avatar-types';

function unwrap<T>(response: { data: { data: T } }): T {
  return response.data.data;
}

export async function createUserAvatarUploadSession(
  input: CreateUserAvatarUploadInput,
): Promise<UserAvatarUploadSession> {
  return unwrap(
    await userClient.post<UserAvatarUploadSessionResponse>(
      '/users/me/avatar-upload-sessions',
      input,
    ),
  );
}

/** 头像上传地址只允许对象存储 PUT，不能经过带 API 基地址的 userClient。 */
export async function uploadUserAvatarObject(
  uploadUrl: string,
  requiredHeaders: Record<string, string>,
  file: Blob,
  options: {
    signal?: AbortSignal;
    onProgress?: (loaded: number, total: number) => void;
  } = {},
): Promise<void> {
  if (typeof XMLHttpRequest !== 'undefined') {
    await uploadWithProgress(uploadUrl, requiredHeaders, file, options);
    return;
  }
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: requiredHeaders,
    body: file,
    credentials: 'omit',
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) throw new UserAvatarStorageError(response.status);
}

function uploadWithProgress(
  uploadUrl: string,
  requiredHeaders: Record<string, string>,
  file: Blob,
  options: { signal?: AbortSignal; onProgress?: (loaded: number, total: number) => void },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let settled = false;
    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', abort);
      callback();
    };
    const abort = (): void => {
      request.abort();
      finish(() => reject(new Error('头像上传已取消')));
    };

    request.open('PUT', uploadUrl);
    for (const [name, value] of Object.entries(requiredHeaders)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event): void => {
      if (event.lengthComputable) options.onProgress?.(event.loaded, event.total);
    };
    request.onload = (): void => {
      if (request.status >= 200 && request.status < 300) finish(resolve);
      else finish(() => reject(new UserAvatarStorageError(request.status)));
    };
    request.onerror = (): void => finish(() => reject(new UserAvatarStorageError(0)));
    request.onabort = (): void => {
      if (!settled) finish(() => reject(new Error('头像上传已取消')));
    };
    if (options.signal?.aborted) {
      abort();
      return;
    }
    options.signal?.addEventListener('abort', abort, { once: true });
    request.send(file);
  });
}

export async function completeUserAvatarUpload(assetId: string): Promise<CompletedUserAvatar> {
  return unwrap(
    await userClient.post<CompletedUserAvatarResponse>(
      `/users/me/avatar-upload-sessions/${encodeURIComponent(assetId)}/complete`,
    ),
  );
}

export async function activateUserAvatar(assetId: string): Promise<UserSummary> {
  return unwrap(
    await userClient.put<UserAvatarProfileResponse>('/users/me/avatar', { assetId }),
  );
}

export async function removeUserAvatar(): Promise<null> {
  return unwrap(await userClient.delete<UserAvatarRemoveResponse>('/users/me/avatar'));
}

export async function getOwnUserAvatar(
  size: UserAvatarSize,
  version: string,
): Promise<Blob> {
  return readAvatarBlob('/users/me/avatar', { size, version });
}

export async function getLedgerMemberAvatar(
  ledgerId: string,
  userId: string,
  size: UserAvatarSize,
  version: string,
): Promise<Blob> {
  return readAvatarBlob(
    `/ledgers/${encodeURIComponent(ledgerId)}/members/${encodeURIComponent(userId)}/avatar`,
    { size, version },
  );
}

async function readAvatarBlob(
  path: string,
  params: { size: UserAvatarSize; version: string },
): Promise<Blob> {
  const response = await userClient.get<Blob>(path, {
    params,
    responseType: 'blob',
  });
  if (!(response.data instanceof Blob)) {
    throw new Error('头像响应不是图片数据');
  }
  return response.data;
}

export class UserAvatarStorageError extends Error {
  readonly status: number;

  constructor(status: number) {
    super('头像图片上传失败，请重试');
    this.name = 'UserAvatarStorageError';
    this.status = status;
  }
}
