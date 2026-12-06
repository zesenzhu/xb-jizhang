import assert from 'node:assert/strict';
import type { AxiosAdapter } from 'axios';
import {
  activateUserAvatar,
  completeUserAvatarUpload,
  createUserAvatarUploadSession,
  getLedgerMemberAvatar,
  getOwnUserAvatar,
  removeUserAvatar,
  uploadUserAvatarObject,
  UserAvatarStorageError,
} from '../src/lib/api/avatar-api';
import { userClient } from '../src/lib/api/user-client';

function successResponse(config: Parameters<AxiosAdapter>[0], data: unknown) {
  return Promise.resolve({
    data: { success: true, code: 0, message: '操作成功', data },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  });
}

void (async () => {
  const originalAdapter = userClient.defaults.adapter;
  const originalFetch = globalThis.fetch;
  const originalXhr = globalThis.XMLHttpRequest;
  const requests: Array<{ method?: string; url?: string; data?: unknown; params?: unknown; responseType?: string }> = [];
  const storageRequests: Array<{ input: RequestInfo | URL; init: RequestInit | undefined }> = [];
  const image = new Blob(['avatar-image'], { type: 'image/jpeg' });

  userClient.defaults.adapter = async (config) => {
    requests.push({
      method: config.method,
      url: config.url,
      data: config.data,
      params: config.params,
      responseType: config.responseType,
    });
    if (config.url?.endsWith('/avatar-upload-sessions')) {
      return successResponse(config, {
        assetId: 'asset-1',
        status: 'PENDING',
        uploadMethod: 'PUT',
        uploadUrl: 'https://storage.example.test/avatar-1',
        requiredHeaders: { 'Content-Type': 'image/jpeg' },
        expiresAt: '2026-12-06T12:00:00.000Z',
        reused: false,
      });
    }
    if (config.url?.endsWith('/complete')) {
      return successResponse(config, {
        assetId: 'asset-1',
        status: 'READY',
        version: 'version-1',
        mimeType: 'image/jpeg',
        sizeBytes: 11,
        thumbnailSizeBytes: 5,
        width: 128,
        height: 128,
      });
    }
    if (config.url === '/users/me/avatar') {
      if (config.method === 'put') {
        return successResponse(config, {
          id: 'user-1',
          username: 'xiaobao',
          nickname: '小宝',
          email: null,
          avatar: { version: 'version-1' },
          isActive: true,
          createdAt: '2026-12-06T00:00:00.000Z',
          updatedAt: '2026-12-06T00:00:00.000Z',
        });
      }
      if (config.method === 'get') {
        return Promise.resolve({
          data: image,
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'image/jpeg' },
          config,
        });
      }
      return successResponse(config, null);
    }
    return Promise.resolve({
      data: image,
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'image/jpeg' },
      config,
    });
  };

  try {
    globalThis.fetch = async (input, init) => {
      storageRequests.push({ input, init });
      return { ok: true, status: 200 } as Response;
    };

    const session = await createUserAvatarUploadSession({
      clientRequestId: 'request-1',
      fileName: 'avatar.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: image.size,
    });
    await uploadUserAvatarObject(session.uploadUrl, session.requiredHeaders, image);

    const progress: number[] = [];
    class FakeXMLHttpRequest {
      status = 204;
      upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = {
        onprogress: null,
      };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open(): void {}
      setRequestHeader(): void {}
      send(body: Blob): void {
        this.upload.onprogress?.({ lengthComputable: true, loaded: body.size, total: body.size });
        this.onload?.();
      }
      abort(): void {
        this.onabort?.();
      }
    }
    globalThis.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;
    await uploadUserAvatarObject(
      'https://storage.example.test/avatar-2',
      { 'Content-Type': 'image/jpeg' },
      image,
      { onProgress: (loaded, total) => progress.push(Math.round((loaded / total) * 100)) },
    );
    const completed = await completeUserAvatarUpload(session.assetId);
    const updated = await activateUserAvatar(session.assetId);
    const ownImage = await getOwnUserAvatar('original', completed.version);
    const memberImage = await getLedgerMemberAvatar('ledger-1', 'user-2', 'thumbnail', 'version-2');
    const removed = await removeUserAvatar();

    assert.equal(session.status, 'PENDING');
    assert.equal(completed.status, 'READY');
    assert.deepEqual(updated.avatar, { version: 'version-1' });
    assert.equal(ownImage, image);
    assert.equal(memberImage, image);
    assert.equal(removed, null);
    assert.deepEqual(storageRequests[0], {
      input: session.uploadUrl,
      init: {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: image,
        credentials: 'omit',
      },
    });
    assert.deepEqual(progress, [100]);
    assert.equal(requests[0]?.method, 'post');
    assert.equal(requests[0]?.url, '/users/me/avatar-upload-sessions');
    assert.equal(requests[1]?.url, '/users/me/avatar-upload-sessions/asset-1/complete');
    assert.equal(requests[2]?.method, 'put');
    assert.deepEqual(JSON.parse(String(requests[2]?.data)), { assetId: 'asset-1' });
    assert.equal(requests[3]?.responseType, 'blob');
    assert.deepEqual(requests[3]?.params, { size: 'original', version: 'version-1' });
    assert.equal(requests[4]?.url, '/ledgers/ledger-1/members/user-2/avatar');
    assert.deepEqual(requests[4]?.params, { size: 'thumbnail', version: 'version-2' });
    assert.equal(requests[5]?.method, 'delete');

    globalThis.XMLHttpRequest = originalXhr;
    globalThis.fetch = async () => ({ ok: false, status: 403 }) as Response;
    await assert.rejects(
      uploadUserAvatarObject(session.uploadUrl, session.requiredHeaders, image),
      (error: unknown) => error instanceof UserAvatarStorageError && error.status === 403,
      '对象存储拒绝 PUT 时应返回可识别的上传错误',
    );
    console.log('avatar api contract passed');
  } finally {
    userClient.defaults.adapter = originalAdapter;
    globalThis.fetch = originalFetch;
    globalThis.XMLHttpRequest = originalXhr;
  }
})();
