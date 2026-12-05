import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  OBJECT_STORAGE,
  type ObjectStoragePort,
} from '../attachment/object-storage/object-storage.port';

const CLEANUP_BATCH_SIZE = 100;

const cleanupAssetSelect = {
  id: true,
  userId: true,
  status: true,
  uploadExpiresAt: true,
  processingLeaseExpiresAt: true,
  orphanExpiresAt: true,
  supersededAt: true,
  sourceObjectKey: true,
  originalObjectKey: true,
  thumbnailObjectKey: true,
} as const;

type CleanupAsset = {
  id: string;
  userId: string;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'SUPERSEDED' | 'DELETED';
  uploadExpiresAt: Date | null;
  processingLeaseExpiresAt: Date | null;
  orphanExpiresAt: Date | null;
  supersededAt: Date | null;
  sourceObjectKey: string;
  originalObjectKey: string;
  thumbnailObjectKey: string;
};

@Injectable()
export class UserAvatarCleanupService {
  private readonly logger = new Logger(UserAvatarCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStoragePort,
  ) {}

  async cleanupOnce(now = new Date()): Promise<void> {
    const expired = await this.prisma.userAvatarAsset.findMany({
      where: {
        OR: [
          { status: 'PENDING', uploadExpiresAt: { lte: now } },
          { status: 'PROCESSING', processingLeaseExpiresAt: { lte: now } },
          { status: 'READY', orphanExpiresAt: { lte: now } },
          { status: 'SUPERSEDED', supersededAt: { lte: now } },
        ],
      },
      select: cleanupAssetSelect,
      take: CLEANUP_BATCH_SIZE,
    });

    for (const candidate of expired) {
      const asset = await this.expireCandidate(candidate, now);
      if (asset) {
        await this.purge(asset.id, [
          asset.sourceObjectKey,
          asset.originalObjectKey,
          asset.thumbnailObjectKey,
        ]);
      }
    }

    const deleted = await this.prisma.userAvatarAsset.findMany({
      where: { status: 'DELETED', purgedAt: null },
      select: cleanupAssetSelect,
      take: CLEANUP_BATCH_SIZE,
    });
    for (const asset of deleted) {
      const user = await this.prisma.user.findUnique({
        where: { id: asset.userId },
        select: { currentAvatarAssetId: true },
      });
      if (user?.currentAvatarAssetId === asset.id) continue;
      await this.purge(asset.id, [
        asset.sourceObjectKey,
        asset.originalObjectKey,
        asset.thumbnailObjectKey,
      ]);
    }
  }

  private async expireCandidate(candidate: CleanupAsset, now: Date): Promise<CleanupAsset | null> {
    return this.prisma.$transaction(async (transaction) => {
      const lockedUser = await transaction.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT id FROM "user" WHERE id = ${candidate.userId} FOR UPDATE`,
      );
      if (lockedUser.length === 0) return null;
      const user = await transaction.user.findUnique({
        where: { id: candidate.userId },
        select: { currentAvatarAssetId: true },
      });
      if (user?.currentAvatarAssetId === candidate.id) return null;

      const current = await transaction.userAvatarAsset.findUnique({
        where: { id: candidate.id },
        select: cleanupAssetSelect,
      });
      if (!current || current.status !== candidate.status || !this.isExpired(current, now))
        return null;

      if (
        current.status === 'PROCESSING' &&
        current.uploadExpiresAt &&
        current.uploadExpiresAt > now
      ) {
        await transaction.userAvatarAsset.updateMany({
          where: {
            id: current.id,
            status: 'PROCESSING',
            processingLeaseExpiresAt: { lte: now },
          },
          data: { status: 'PENDING', processingLeaseExpiresAt: null },
        });
        return null;
      }

      const updated = await transaction.userAvatarAsset.updateMany({
        where: { id: current.id, status: current.status },
        data: {
          status: 'DELETED',
          deletedAt: now,
          processingLeaseExpiresAt: null,
        },
      });
      return updated.count === 1 ? current : null;
    });
  }

  private isExpired(asset: CleanupAsset, now: Date): boolean {
    if (asset.status === 'PENDING')
      return Boolean(asset.uploadExpiresAt && asset.uploadExpiresAt <= now);
    if (asset.status === 'PROCESSING') {
      return Boolean(asset.processingLeaseExpiresAt && asset.processingLeaseExpiresAt <= now);
    }
    if (asset.status === 'READY')
      return Boolean(asset.orphanExpiresAt && asset.orphanExpiresAt <= now);
    if (asset.status === 'SUPERSEDED')
      return Boolean(asset.supersededAt && asset.supersededAt <= now);
    return false;
  }

  private async purge(assetId: string, objectKeys: string[]): Promise<void> {
    try {
      await Promise.all(objectKeys.map((objectKey) => this.storage.deleteObject(objectKey)));
      await this.prisma.userAvatarAsset.update({
        where: { id: assetId },
        data: { purgedAt: new Date(), lastPurgeError: null },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '头像对象删除失败';
      this.logger.warn(`头像资源清理失败 ${assetId}: ${message}`);
      await this.prisma.userAvatarAsset.update({
        where: { id: assetId },
        data: {
          purgeAttempts: { increment: 1 },
          lastPurgeError: message.slice(0, 500),
        },
      });
    }
  }
}
