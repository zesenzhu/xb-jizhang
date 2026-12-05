import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createObjectStorage } from './object-storage.factory';
import { DisabledObjectStorage } from './disabled-object-storage';
import { OBJECT_STORAGE } from './object-storage.port';

@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const provider = configService.get<string>('OBJECT_STORAGE_PROVIDER')?.trim();
        // 兼容旧部署：未配置 Provider 且附件关闭时仍可启动；一旦显式配置 Provider，
        // 对象存储由所有资源模块共享，不能再被 ATTACHMENT_ENABLED 关闭。
        if (
          provider === 'disabled' ||
          (!provider && configService.get<string>('ATTACHMENT_ENABLED') !== 'true')
        ) {
          return new DisabledObjectStorage();
        }
        return createObjectStorage(configService);
      },
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class ObjectStorageModule {}
