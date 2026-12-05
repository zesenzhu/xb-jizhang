import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import sharp, { type Metadata, type Sharp } from 'sharp';
import { PrismaService } from '../prisma/prisma.service';
import {
  OBJECT_STORAGE,
  type ObjectStoragePort,
} from '../attachment/object-storage/object-storage.port';
import {
  USER_AVATAR_MAX_BYTES,
  USER_AVATAR_MAX_OUTPUT_BYTES,
  USER_AVATAR_MAX_PIXELS,
  USER_AVATAR_MIME_TYPES,
  USER_AVATAR_ORPHAN_TTL_MS,
  USER_AVATAR_PROCESSING_LEASE_MS,
  USER_AVATAR_THUMBNAIL_SIZE,
  detectUserAvatarMimeType,
  extensionForUserAvatar,
  userAvatarMimeTypeForImageFormat,
  type UserAvatarMimeType,
  type UserAvatarSize,
} from './user-avatar.constants';
import type {
  CompletedUserAvatar,
  CreateUserAvatarUploadInput,
  UserAvatarImage,
  UserAvatarUploadSession,
} from './user-avatar.types';

const avatarSelect = {
  id: true,
  userId: true,
  clientRequestId: true,
  version: true,
  sourceObjectKey: true,
  originalObjectKey: true,
  thumbnailObjectKey: true,
  originalName: true,
  declaredMimeType: true,
  declaredSizeBytes: true,
  mimeType: true,
  sizeBytes: true,
  thumbnailSizeBytes: true,
  width: true,
  height: true,
  status: true,
  uploadExpiresAt: true,
  processingLeaseExpiresAt: true,
  orphanExpiresAt: true,
  supersededAt: true,
  uploadedAt: true,
  deletedAt: true,
  createdAt: true,
} as const;

type AvatarRecord = Prisma.UserAvatarAssetGetPayload<{
  select: typeof avatarSelect;
}>;
type AvatarTransactionClient = Prisma.TransactionClient;

@Injectable()
export class UserAvatarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStoragePort,
  ) {}

  async createUploadSession(
    userId: string,
    input: CreateUserAvatarUploadInput,
  ): Promise<UserAvatarUploadSession> {
    this.validateCreateInput(input);
    const existing = await this.prisma.userAvatarAsset.findUnique({
      where: {
        userId_clientRequestId: {
          userId,
          clientRequestId: input.clientRequestId,
        },
      },
      select: avatarSelect,
    });
    if (existing) {
      this.ensureSameDeclaration(existing, input);
      if (existing.status !== 'PENDING') throw this.stateConflictException(existing.status);
      if (!existing.uploadExpiresAt || existing.uploadExpiresAt <= new Date()) {
        throw this.stateConflictException('EXPIRED');
      }
      return this.signUpload(existing, true);
    }

    const assetId = randomUUID();
    const version = randomUUID();
    const extension = extensionForUserAvatar(input.mimeType);
    const sourceObjectKey = `users/${userId}/avatars/${assetId}/source.${extension}`;
    const originalObjectKey = `users/${userId}/avatars/${assetId}/${version}/original.${extension}`;
    const thumbnailObjectKey = `users/${userId}/avatars/${assetId}/${version}/thumbnail.${extension}`;
    const expiresAt = new Date(Date.now() + this.uploadTtlMs());
    let record: AvatarRecord;
    try {
      record = await this.prisma.userAvatarAsset.create({
        data: {
          id: assetId,
          userId,
          clientRequestId: input.clientRequestId,
          version,
          sourceObjectKey,
          originalObjectKey,
          thumbnailObjectKey,
          originalName: this.normalizeFileName(input.fileName),
          declaredMimeType: input.mimeType,
          declaredSizeBytes: input.sizeBytes,
          status: 'PENDING',
          uploadExpiresAt: expiresAt,
          orphanExpiresAt: new Date(Date.now() + USER_AVATAR_ORPHAN_TTL_MS),
        },
        select: avatarSelect,
      });
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const concurrent = await this.prisma.userAvatarAsset.findUnique({
        where: {
          userId_clientRequestId: {
            userId,
            clientRequestId: input.clientRequestId,
          },
        },
        select: avatarSelect,
      });
      if (!concurrent) throw error;
      this.ensureSameDeclaration(concurrent, input);
      if (concurrent.status !== 'PENDING') throw this.stateConflictException(concurrent.status);
      return this.signUpload(concurrent, true);
    }

    try {
      return await this.signUpload(record, false);
    } catch (error) {
      await this.prisma.userAvatarAsset.updateMany({
        where: { id: assetId, status: 'PENDING' },
        data: {
          status: 'DELETED',
          deletedAt: new Date(),
          lastUploadError: this.errorMessage(error),
        },
      });
      throw this.storageUnavailableException();
    }
  }

  async complete(userId: string, assetId: string): Promise<CompletedUserAvatar> {
    const record = await this.prisma.userAvatarAsset.findFirst({
      where: { id: assetId, userId },
      select: avatarSelect,
    });
    if (!record || record.status === 'DELETED' || record.status === 'SUPERSEDED') {
      throw this.notFoundException();
    }
    if (record.status === 'READY') return this.toCompleted(record);

    const now = new Date();
    if (
      record.status === 'PROCESSING' &&
      (!record.processingLeaseExpiresAt || record.processingLeaseExpiresAt > now)
    ) {
      throw this.stateConflictException('PROCESSING');
    }
    if (record.status === 'PENDING' && (!record.uploadExpiresAt || record.uploadExpiresAt <= now)) {
      throw this.stateConflictException('EXPIRED');
    }

    const claimed = await this.prisma.userAvatarAsset.updateMany({
      where: {
        id: assetId,
        userId,
        OR: [
          { status: 'PENDING', uploadExpiresAt: { gt: now } },
          { status: 'PROCESSING', processingLeaseExpiresAt: { lte: now } },
        ],
      },
      data: {
        status: 'PROCESSING',
        processingLeaseExpiresAt: new Date(Date.now() + USER_AVATAR_PROCESSING_LEASE_MS),
      },
    });
    if (claimed.count !== 1) {
      const latest = await this.prisma.userAvatarAsset.findFirst({
        where: { id: assetId, userId },
        select: avatarSelect,
      });
      if (latest?.status === 'READY') return this.toCompleted(latest);
      throw this.stateConflictException(latest?.status ?? 'UNKNOWN');
    }

    try {
      const head = await this.storage.headObject(record.sourceObjectKey);
      if (head.contentLength <= 0 || head.contentLength > USER_AVATAR_MAX_BYTES) {
        throw this.tooLargeException();
      }
      if (head.contentLength !== record.declaredSizeBytes) {
        throw this.invalidInputException('上传文件大小与声明不一致');
      }
      const object = await this.storage.readObject(record.sourceObjectKey, USER_AVATAR_MAX_BYTES);
      if (object.body.length <= 0 || object.body.length > USER_AVATAR_MAX_BYTES) {
        throw this.tooLargeException();
      }
      if (object.body.length !== head.contentLength) {
        throw this.storageUnavailableException();
      }
      const actualMimeType = detectUserAvatarMimeType(object.body.subarray(0, 32));
      if (!actualMimeType || actualMimeType !== record.declaredMimeType) {
        throw this.unsupportedMediaTypeException();
      }

      const image = sharp(object.body, {
        limitInputPixels: USER_AVATAR_MAX_PIXELS,
      });
      let metadata: Metadata;
      try {
        metadata = await image.metadata();
      } catch {
        throw this.unsupportedMediaTypeException();
      }
      if (
        !metadata.width ||
        !metadata.height ||
        metadata.width * metadata.height > USER_AVATAR_MAX_PIXELS ||
        (metadata.pages ?? 1) > 1
      ) {
        throw this.unsupportedMediaTypeException();
      }
      if (userAvatarMimeTypeForImageFormat(metadata.format) !== actualMimeType) {
        throw this.unsupportedMediaTypeException();
      }
      let original: Buffer;
      let thumbnail: Buffer;
      try {
        original = await this.render(image.clone().rotate(), actualMimeType);
        thumbnail = await this.render(
          image.clone().rotate().resize(USER_AVATAR_THUMBNAIL_SIZE, USER_AVATAR_THUMBNAIL_SIZE, {
            fit: 'cover',
          }),
          actualMimeType,
        );
      } catch {
        throw this.unsupportedMediaTypeException();
      }
      const normalizedMetadata = await sharp(original).metadata();
      if (
        original.length > USER_AVATAR_MAX_OUTPUT_BYTES ||
        thumbnail.length > USER_AVATAR_MAX_OUTPUT_BYTES
      ) {
        throw this.tooLargeException();
      }

      await this.storage.putObject(record.originalObjectKey, original, actualMimeType);
      await this.storage.putObject(record.thumbnailObjectKey, thumbnail, actualMimeType);
      const updated = await this.prisma.userAvatarAsset.updateMany({
        where: { id: assetId, userId, status: 'PROCESSING' },
        data: {
          status: 'READY',
          mimeType: actualMimeType,
          sizeBytes: original.length,
          thumbnailSizeBytes: thumbnail.length,
          width: normalizedMetadata.width ?? metadata.width,
          height: normalizedMetadata.height ?? metadata.height,
          uploadedAt: new Date(),
          processingLeaseExpiresAt: null,
          orphanExpiresAt: new Date(Date.now() + USER_AVATAR_ORPHAN_TTL_MS),
          lastUploadError: null,
        },
      });
      if (updated.count !== 1) throw this.stateConflictException('READY');
      await this.safeDelete(record.sourceObjectKey);
      return {
        assetId,
        status: 'READY',
        version: record.version,
        mimeType: actualMimeType,
        sizeBytes: original.length,
        thumbnailSizeBytes: thumbnail.length,
        width: normalizedMetadata.width ?? metadata.width,
        height: normalizedMetadata.height ?? metadata.height,
      };
    } catch (error) {
      await this.recoverOrDelete(record, error);
      if (this.isStorageNotFound(error)) {
        throw this.stateConflictException('SOURCE_MISSING');
      }
      if (error instanceof BadRequestException) throw error;
      if (
        error instanceof PayloadTooLargeException ||
        error instanceof UnsupportedMediaTypeException
      ) {
        throw error;
      }
      if (error instanceof ConflictException) throw error;
      throw this.storageUnavailableException();
    }
  }

  async activate(userId: string, assetId: string): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await this.lockUser(transaction, userId);
      const user = await transaction.user.findUnique({
        where: { id: userId },
        select: { currentAvatarAssetId: true },
      });
      if (!user) throw this.notFoundException();
      if (user.currentAvatarAssetId === assetId) return;
      const asset = await transaction.userAvatarAsset.findUnique({
        where: { id: assetId },
        select: avatarSelect,
      });
      if (!asset || asset.userId !== userId || asset.status !== 'READY') {
        throw this.notFoundException();
      }
      if (user.currentAvatarAssetId) {
        await transaction.userAvatarAsset.updateMany({
          where: { id: user.currentAvatarAssetId, userId },
          data: { status: 'SUPERSEDED', supersededAt: new Date() },
        });
      }
      await transaction.user.update({
        where: { id: userId },
        data: { currentAvatarAssetId: assetId },
      });
    });
  }

  async remove(userId: string): Promise<null> {
    await this.prisma.$transaction(async (transaction) => {
      await this.lockUser(transaction, userId);
      const user = await transaction.user.findUnique({
        where: { id: userId },
        select: { currentAvatarAssetId: true },
      });
      if (!user?.currentAvatarAssetId) return;
      await transaction.user.update({
        where: { id: userId },
        data: { currentAvatarAssetId: null },
      });
      await transaction.userAvatarAsset.updateMany({
        where: { id: user.currentAvatarAssetId, userId },
        data: { status: 'SUPERSEDED', supersededAt: new Date() },
      });
    });
    return null;
  }

  async getOwnImage(
    userId: string,
    size: UserAvatarSize,
    version: string,
  ): Promise<UserAvatarImage> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { currentAvatar: { select: avatarSelect } },
    });
    const asset = user?.currentAvatar;
    if (!asset || asset.status !== 'READY' || asset.version !== version)
      throw this.notFoundException();
    return this.readImage(asset, size);
  }

  async getMemberImage(
    viewerId: string,
    ledgerId: string,
    targetUserId: string,
    size: UserAvatarSize,
    version: string,
  ): Promise<UserAvatarImage> {
    const [viewer, target] = await Promise.all([
      this.prisma.ledgerMember.findUnique({
        where: { ledgerId_userId: { ledgerId, userId: viewerId } },
        select: { status: true },
      }),
      this.prisma.ledgerMember.findUnique({
        where: { ledgerId_userId: { ledgerId, userId: targetUserId } },
        select: { status: true },
      }),
    ]);
    if (viewer?.status !== 'ACTIVE' || target?.status !== 'ACTIVE') throw this.notFoundException();
    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { currentAvatar: { select: avatarSelect } },
    });
    const asset = user?.currentAvatar;
    if (!asset || asset.status !== 'READY' || asset.version !== version)
      throw this.notFoundException();
    return this.readImage(asset, size);
  }

  private async readImage(record: AvatarRecord, size: UserAvatarSize): Promise<UserAvatarImage> {
    const objectKey = size === 'thumbnail' ? record.thumbnailObjectKey : record.originalObjectKey;
    try {
      const object = await this.storage.readObject(objectKey, USER_AVATAR_MAX_OUTPUT_BYTES);
      return {
        body: object.body,
        contentType: (record.mimeType ?? 'image/jpeg') as UserAvatarMimeType,
        size,
      };
    } catch {
      throw this.storageUnavailableException();
    }
  }

  private async signUpload(
    record: AvatarRecord,
    reused: boolean,
  ): Promise<UserAvatarUploadSession> {
    try {
      const signed = await this.storage.createUploadUrl(
        record.sourceObjectKey,
        record.declaredMimeType,
        this.uploadTtlSeconds(),
      );
      if (record.uploadExpiresAt?.getTime() !== signed.expiresAt.getTime()) {
        await this.prisma.userAvatarAsset.update({
          where: { id: record.id },
          data: { uploadExpiresAt: signed.expiresAt },
        });
      }
      return {
        assetId: record.id,
        status: record.status,
        uploadMethod: 'PUT',
        uploadUrl: signed.url,
        requiredHeaders: signed.headers,
        expiresAt: signed.expiresAt,
        reused,
      };
    } catch {
      throw this.storageUnavailableException();
    }
  }

  private async render(image: Sharp, mimeType: UserAvatarMimeType): Promise<Buffer> {
    if (mimeType === 'image/png') return image.png().toBuffer();
    if (mimeType === 'image/webp') return image.webp({ quality: 90 }).toBuffer();
    return image.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  }

  private async recoverOrDelete(record: AvatarRecord, error: unknown): Promise<void> {
    const isPermanent =
      error instanceof PayloadTooLargeException || error instanceof UnsupportedMediaTypeException;
    await this.prisma.userAvatarAsset.updateMany({
      where: { id: record.id, status: 'PROCESSING' },
      data: isPermanent
        ? {
            status: 'DELETED',
            deletedAt: new Date(),
            processingLeaseExpiresAt: null,
            lastUploadError: this.errorMessage(error),
          }
        : {
            status: 'PENDING',
            processingLeaseExpiresAt: null,
            lastUploadError: this.errorMessage(error),
          },
    });
    await Promise.all([
      this.safeDelete(record.originalObjectKey),
      this.safeDelete(record.thumbnailObjectKey),
      ...(isPermanent ? [this.safeDelete(record.sourceObjectKey)] : []),
    ]);
  }

  private async safeDelete(objectKey: string): Promise<void> {
    try {
      await this.storage.deleteObject(objectKey);
    } catch {
      // 清理失败由后续资源清理任务重试，不影响数据库中头像状态。
    }
  }

  private async lockUser(transaction: AvatarTransactionClient, userId: string): Promise<void> {
    const rows = await transaction.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE`,
    );
    if (rows.length === 0) throw this.notFoundException();
  }

  private validateCreateInput(input: CreateUserAvatarUploadInput): void {
    if (!USER_AVATAR_MIME_TYPES.includes(input.mimeType)) throw this.invalidInputException();
    if (input.sizeBytes <= 0 || input.sizeBytes > USER_AVATAR_MAX_BYTES)
      throw this.tooLargeException();
    if (!input.fileName.trim()) throw this.invalidInputException();
  }

  private ensureSameDeclaration(record: AvatarRecord, input: CreateUserAvatarUploadInput): void {
    if (
      record.declaredMimeType !== input.mimeType ||
      record.declaredSizeBytes !== input.sizeBytes ||
      record.originalName !== this.normalizeFileName(input.fileName)
    ) {
      throw this.invalidInputException('同一 clientRequestId 不能复用不同文件');
    }
  }

  private normalizeFileName(fileName: string): string {
    return fileName
      .split('')
      .map((character) => {
        const code = character.charCodeAt(0);
        return character === '\\' || character === '/' || code <= 0x1f || code === 0x7f
          ? '_'
          : character;
      })
      .join('')
      .trim()
      .slice(0, 255);
  }

  private uploadTtlMs(): number {
    return this.uploadTtlSeconds() * 1000;
  }

  private uploadTtlSeconds(): number {
    const raw = this.config.get<string | number>('OBJECT_STORAGE_UPLOAD_URL_TTL_SECONDS');
    const value = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 600;
  }

  private toCompleted(record: AvatarRecord): CompletedUserAvatar {
    if (
      record.status !== 'READY' ||
      !record.mimeType ||
      !record.sizeBytes ||
      !record.thumbnailSizeBytes ||
      !record.width ||
      !record.height
    )
      throw this.stateConflictException(record.status);
    return {
      assetId: record.id,
      status: 'READY',
      version: record.version,
      mimeType: record.mimeType as UserAvatarMimeType,
      sizeBytes: record.sizeBytes,
      thumbnailSizeBytes: record.thumbnailSizeBytes,
      width: record.width,
      height: record.height,
    };
  }

  private invalidInputException(message = '头像参数不合法'): BadRequestException {
    return new BadRequestException({ code: 40051, message, data: null });
  }

  private notFoundException(): NotFoundException {
    return new NotFoundException({
      code: 40401,
      message: '头像资源不可见',
      data: null,
    });
  }

  private stateConflictException(status: string): ConflictException {
    return new ConflictException({
      code: 40951,
      message: '头像资源状态已变化，请重试',
      data: { status },
    });
  }

  private tooLargeException(): PayloadTooLargeException {
    return new PayloadTooLargeException({
      code: 41301,
      message: '头像图片超过 2 MiB 限制',
      data: null,
    });
  }

  private unsupportedMediaTypeException(): UnsupportedMediaTypeException {
    return new UnsupportedMediaTypeException({
      code: 41501,
      message: '头像图片格式或内容无效',
      data: null,
    });
  }

  private storageUnavailableException(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 50351,
      message: '头像对象存储暂不可用',
      data: null,
    });
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message.slice(0, 500) : '头像处理失败';
  }

  private isStorageNotFound(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as {
      name?: string;
      code?: string;
      status?: number;
      $metadata?: { httpStatusCode?: number };
    };
    return (
      candidate.name === 'NoSuchKey' ||
      candidate.name === 'NotFound' ||
      candidate.code === 'NoSuchKey' ||
      candidate.status === 404 ||
      candidate.$metadata?.httpStatusCode === 404
    );
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
