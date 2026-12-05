import type { ObjectStoragePort } from '../attachment/object-storage/object-storage.port';
import { PrismaService } from '../prisma/prisma.service';
import { UserAvatarCleanupService } from './user-avatar-cleanup.service';

describe('UserAvatarCleanupService', () => {
  const now = new Date('2026-12-05T10:00:00.000Z');
  const expiredAsset = {
    id: 'asset-1',
    userId: 'user-1',
    status: 'READY',
    uploadExpiresAt: null,
    processingLeaseExpiresAt: null,
    orphanExpiresAt: new Date(now.getTime() - 1),
    supersededAt: null,
    sourceObjectKey: 'source',
    originalObjectKey: 'original',
    thumbnailObjectKey: 'thumbnail',
  };

  const createDependencies = () => {
    const transaction = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'user-1' }]),
      user: {
        findUnique: jest.fn().mockResolvedValue({ currentAvatarAssetId: null }),
      },
      userAvatarAsset: {
        findUnique: jest.fn().mockResolvedValue(expiredAsset),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      userAvatarAsset: {
        findMany: jest.fn().mockResolvedValueOnce([expiredAsset]).mockResolvedValueOnce([]),
        update: jest.fn().mockResolvedValue({}),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ currentAvatarAssetId: null }),
      },
      $transaction: jest.fn(async (callback: (client: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    };
    const storage: jest.Mocked<ObjectStoragePort> = {
      createUploadUrl: jest.fn(),
      createDownloadUrl: jest.fn(),
      headObject: jest.fn(),
      readPrefix: jest.fn(),
      readObject: jest.fn(),
      putObject: jest.fn(),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      ensureCors: jest.fn(),
    };
    return {
      transaction,
      prisma,
      storage,
      service: new UserAvatarCleanupService(prisma as unknown as PrismaService, storage),
    };
  };

  it('给定未激活的过期 READY 头像，当清理时，则先在用户行锁内标记删除再清理对象', async () => {
    const dependencies = createDependencies();

    await dependencies.service.cleanupOnce(now);

    expect(dependencies.transaction.$queryRaw).toHaveBeenCalled();
    expect(dependencies.transaction.userAvatarAsset.updateMany).toHaveBeenCalledWith({
      where: { id: 'asset-1', status: 'READY' },
      data: expect.objectContaining({ status: 'DELETED' }),
    });
    expect(dependencies.storage.deleteObject).toHaveBeenCalledTimes(3);
    expect(dependencies.prisma.userAvatarAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset-1' },
      data: { purgedAt: expect.any(Date), lastPurgeError: null },
    });
  });

  it('给定用户头像当前指针指向过期资源，当清理时，则保留当前头像和对象', async () => {
    const dependencies = createDependencies();
    dependencies.transaction.user.findUnique.mockResolvedValue({
      currentAvatarAssetId: 'asset-1',
    });

    await dependencies.service.cleanupOnce(now);

    expect(dependencies.transaction.userAvatarAsset.updateMany).not.toHaveBeenCalled();
    expect(dependencies.storage.deleteObject).not.toHaveBeenCalled();
  });

  it('给定 PROCESSING 租约过期但上传链接仍有效，当清理时，则恢复 PENDING 以便客户端重试', async () => {
    const dependencies = createDependencies();
    const processing = {
      ...expiredAsset,
      status: 'PROCESSING',
      uploadExpiresAt: new Date(now.getTime() + 600_000),
      processingLeaseExpiresAt: new Date(now.getTime() - 1),
    };
    dependencies.prisma.userAvatarAsset.findMany
      .mockReset()
      .mockResolvedValueOnce([processing])
      .mockResolvedValueOnce([]);
    dependencies.transaction.userAvatarAsset.findUnique.mockResolvedValue(processing);

    await dependencies.service.cleanupOnce(now);

    expect(dependencies.transaction.userAvatarAsset.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'asset-1',
        status: 'PROCESSING',
        processingLeaseExpiresAt: { lte: now },
      },
      data: { status: 'PENDING', processingLeaseExpiresAt: null },
    });
    expect(dependencies.storage.deleteObject).not.toHaveBeenCalled();
  });
});
