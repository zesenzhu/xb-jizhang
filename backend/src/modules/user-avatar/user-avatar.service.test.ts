import {
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { PrismaService } from '../prisma/prisma.service';
import type { ObjectStoragePort } from '../attachment/object-storage/object-storage.port';
import { UserAvatarService } from './user-avatar.service';

describe('UserAvatarService', () => {
  const userId = 'user-1';
  const assetId = 'asset-1';
  const version = 'version-1';
  const now = new Date('2026-12-05T08:00:00.000Z');

  const createAsset = (overrides: Record<string, unknown> = {}) => ({
    id: assetId,
    userId,
    clientRequestId: '00000000-0000-0000-0000-000000000001',
    version,
    sourceObjectKey: `users/${userId}/avatars/${assetId}/source.png`,
    originalObjectKey: `users/${userId}/avatars/${assetId}/${version}/original.png`,
    thumbnailObjectKey: `users/${userId}/avatars/${assetId}/${version}/thumbnail.png`,
    originalName: '头像.png',
    declaredMimeType: 'image/png',
    declaredSizeBytes: 1024,
    mimeType: 'image/png',
    sizeBytes: 1024,
    thumbnailSizeBytes: 512,
    width: 2,
    height: 2,
    status: 'PENDING' as const,
    uploadExpiresAt: new Date(Date.now() + 600_000),
    processingLeaseExpiresAt: null,
    orphanExpiresAt: new Date(now.getTime() + 86_400_000),
    supersededAt: null,
    uploadedAt: null,
    deletedAt: null,
    createdAt: now,
    ...overrides,
  });

  const createDependencies = () => {
    const transactionClient = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: userId }]),
      user: { findUnique: jest.fn(), update: jest.fn() },
      userAvatarAsset: { findUnique: jest.fn(), updateMany: jest.fn() },
    };
    const prisma = {
      userAvatarAsset: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      user: { findUnique: jest.fn() },
      ledgerMember: { findUnique: jest.fn() },
      $transaction: jest.fn(async (callback: (client: typeof transactionClient) => unknown) =>
        callback(transactionClient),
      ),
    };
    const storage: jest.Mocked<ObjectStoragePort> = {
      createUploadUrl: jest.fn().mockResolvedValue({
        url: 'https://storage.example/upload',
        headers: { 'Content-Type': 'image/png' },
        expiresAt: new Date(now.getTime() + 600_000),
      }),
      createDownloadUrl: jest.fn(),
      headObject: jest.fn(),
      readPrefix: jest.fn(),
      readObject: jest.fn(),
      putObject: jest.fn().mockResolvedValue(undefined),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      ensureCors: jest.fn(),
    };
    const config = {
      get: jest.fn((key: string) =>
        key === 'OBJECT_STORAGE_UPLOAD_URL_TTL_SECONDS' ? '600' : undefined,
      ),
    } as unknown as ConfigService;
    return {
      prisma,
      transactionClient,
      storage,
      service: new UserAvatarService(prisma as unknown as PrismaService, config, storage),
    };
  };

  it('给定合法图片声明，当创建头像上传会话，则返回短期 PUT 地址', async () => {
    const dependencies = createDependencies();
    const asset = createAsset();
    dependencies.prisma.userAvatarAsset.create.mockResolvedValue(asset);

    const result = await dependencies.service.createUploadSession(userId, {
      clientRequestId: asset.clientRequestId,
      fileName: asset.originalName,
      mimeType: 'image/png',
      sizeBytes: 1024,
    });

    expect(result).toEqual(
      expect.objectContaining({
        assetId,
        status: 'PENDING',
        uploadMethod: 'PUT',
        uploadUrl: 'https://storage.example/upload',
      }),
    );
    expect(dependencies.prisma.userAvatarAsset.create).toHaveBeenCalled();
  });

  it('给定重复请求但文件声明不同，当创建头像上传会话，则拒绝复用请求 ID', async () => {
    const dependencies = createDependencies();
    dependencies.prisma.userAvatarAsset.findUnique.mockResolvedValue(createAsset());

    await expect(
      dependencies.service.createUploadSession(userId, {
        clientRequestId: '00000000-0000-0000-0000-000000000001',
        fileName: 'other.png',
        mimeType: 'image/png',
        sizeBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(Error);
    expect(dependencies.storage.createUploadUrl).not.toHaveBeenCalled();
  });

  it('给定已上传的有效 PNG，当完成头像上传，则校验图片并生成原图与缩略图后变为 READY', async () => {
    const dependencies = createDependencies();
    const source = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();
    const asset = createAsset({ declaredSizeBytes: source.length });
    dependencies.prisma.userAvatarAsset.findFirst.mockResolvedValue(asset);
    dependencies.prisma.userAvatarAsset.updateMany.mockResolvedValue({
      count: 1,
    });
    dependencies.storage.headObject.mockResolvedValue({
      contentLength: source.length,
      contentType: 'image/png',
      etag: 'etag',
    });
    dependencies.storage.readObject.mockResolvedValue({
      body: source,
      contentType: 'image/png',
    });

    const result = await dependencies.service.complete(userId, assetId);

    expect(result).toEqual(
      expect.objectContaining({
        assetId,
        status: 'READY',
        mimeType: 'image/png',
      }),
    );
    expect(dependencies.storage.putObject).toHaveBeenCalledTimes(2);
    expect(dependencies.storage.deleteObject).toHaveBeenCalledWith(asset.sourceObjectKey);
    expect(dependencies.prisma.userAvatarAsset.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PROCESSING' }),
      }),
    );
  });

  it('给定超过 2 MiB 的对象，当完成头像上传，则返回 41301 且不生成变体', async () => {
    const dependencies = createDependencies();
    const asset = createAsset({ declaredSizeBytes: 1024 });
    dependencies.prisma.userAvatarAsset.findFirst.mockResolvedValue(asset);
    dependencies.prisma.userAvatarAsset.updateMany.mockResolvedValue({
      count: 1,
    });
    dependencies.storage.headObject.mockResolvedValue({
      contentLength: 2 * 1024 * 1024 + 1,
      contentType: 'image/png',
      etag: 'etag',
    });

    await expect(dependencies.service.complete(userId, assetId)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
    expect(dependencies.storage.putObject).not.toHaveBeenCalled();
  });

  it('给定对象实际长度与上传声明不符，当完成头像上传，则拒绝处理且不读取对象内容', async () => {
    const dependencies = createDependencies();
    const asset = createAsset({ declaredSizeBytes: 1024 });
    dependencies.prisma.userAvatarAsset.findFirst.mockResolvedValue(asset);
    dependencies.prisma.userAvatarAsset.updateMany.mockResolvedValue({
      count: 1,
    });
    dependencies.storage.headObject.mockResolvedValue({
      contentLength: 2048,
      contentType: 'image/png',
      etag: 'etag',
    });

    await expect(dependencies.service.complete(userId, assetId)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(dependencies.storage.readObject).not.toHaveBeenCalled();
    expect(dependencies.storage.putObject).not.toHaveBeenCalled();
  });

  it('给定声明 MIME 与真实 PNG 内容不一致，当完成头像上传，则标记资源失败且不生成变体', async () => {
    const dependencies = createDependencies();
    const source = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 3,
        background: { r: 0, g: 0, b: 255 },
      },
    })
      .png()
      .toBuffer();
    const asset = createAsset({
      declaredMimeType: 'image/jpeg',
      declaredSizeBytes: source.length,
    });
    dependencies.prisma.userAvatarAsset.findFirst.mockResolvedValue(asset);
    dependencies.prisma.userAvatarAsset.updateMany.mockResolvedValue({
      count: 1,
    });
    dependencies.storage.headObject.mockResolvedValue({
      contentLength: source.length,
      contentType: 'image/jpeg',
      etag: 'etag',
    });
    dependencies.storage.readObject.mockResolvedValue({
      body: source,
      contentType: 'image/jpeg',
    });

    await expect(dependencies.service.complete(userId, assetId)).rejects.toBeInstanceOf(
      UnsupportedMediaTypeException,
    );
    expect(dependencies.prisma.userAvatarAsset.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: assetId, status: 'PROCESSING' },
        data: expect.objectContaining({ status: 'DELETED' }),
      }),
    );
    expect(dependencies.storage.putObject).not.toHaveBeenCalled();
  });

  it('给定非当前用户拥有的头像资源，当激活头像，则返回不可见且不切换资料', async () => {
    const dependencies = createDependencies();
    dependencies.transactionClient.user.findUnique.mockResolvedValue({
      currentAvatarAssetId: null,
    });
    dependencies.transactionClient.userAvatarAsset.findUnique.mockResolvedValue(
      createAsset({ userId: 'other-user', status: 'READY' }),
    );

    await expect(dependencies.service.activate(userId, assetId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(dependencies.transactionClient.user.update).not.toHaveBeenCalled();
  });

  it('给定当前用户拥有 READY 头像，当激活新头像，则切换当前指针并将旧资源标记为过期', async () => {
    const dependencies = createDependencies();
    dependencies.transactionClient.user.findUnique.mockResolvedValue({
      currentAvatarAssetId: 'old-asset',
    });
    dependencies.transactionClient.userAvatarAsset.findUnique.mockResolvedValue(
      createAsset({ status: 'READY' }),
    );
    dependencies.transactionClient.userAvatarAsset.updateMany.mockResolvedValue({ count: 1 });

    await dependencies.service.activate(userId, assetId);

    expect(dependencies.transactionClient.userAvatarAsset.updateMany).toHaveBeenCalledWith({
      where: { id: 'old-asset', userId },
      data: { status: 'SUPERSEDED', supersededAt: expect.any(Date) },
    });
    expect(dependencies.transactionClient.user.update).toHaveBeenCalledWith({
      where: { id: userId },
      data: { currentAvatarAssetId: assetId },
    });
  });

  it('给定调用者和目标用户都是账本活跃成员，当读取头像，则返回对应规格的对象内容', async () => {
    const dependencies = createDependencies();
    dependencies.prisma.ledgerMember.findUnique
      .mockResolvedValueOnce({ status: 'ACTIVE' })
      .mockResolvedValueOnce({ status: 'ACTIVE' });
    dependencies.prisma.user.findUnique.mockResolvedValue({
      currentAvatar: createAsset({ status: 'READY' }),
    });
    const body = Buffer.from('thumbnail');
    dependencies.storage.readObject.mockResolvedValue({
      body,
      contentType: 'image/png',
    });

    const result = await dependencies.service.getMemberImage(
      userId,
      'ledger-1',
      'target-user',
      'thumbnail',
      version,
    );

    expect(result.body).toBe(body);
    expect(dependencies.storage.readObject).toHaveBeenCalledWith(
      expect.stringContaining('/thumbnail.png'),
      expect.any(Number),
    );
  });

  it('给定目标用户不是账本活跃成员，当读取头像，则返回不可见且不读取对象', async () => {
    const dependencies = createDependencies();
    dependencies.prisma.ledgerMember.findUnique
      .mockResolvedValueOnce({ status: 'ACTIVE' })
      .mockResolvedValueOnce({ status: 'REMOVED' });

    await expect(
      dependencies.service.getMemberImage(userId, 'ledger-1', 'target-user', 'thumbnail', version),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(dependencies.storage.readObject).not.toHaveBeenCalled();
  });
});
