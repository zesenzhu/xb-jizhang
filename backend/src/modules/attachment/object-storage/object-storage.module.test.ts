import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DisabledObjectStorage } from './disabled-object-storage';
import { OBJECT_STORAGE, type ObjectStoragePort } from './object-storage.port';
import { ObjectStorageModule } from './object-storage.module';

describe('ObjectStorageModule', () => {
  async function resolveStorage(values: Record<string, string>) {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), ObjectStorageModule],
    })
      .overrideProvider(ConfigService)
      .useValue({ get: jest.fn((key: string) => values[key]) })
      .compile();
    return { module, storage: module.get<ObjectStoragePort>(OBJECT_STORAGE) };
  }

  it('给定显式关闭对象存储，当附件关闭时启动模块，则提供不可用适配器', async () => {
    const { module, storage } = await resolveStorage({
      OBJECT_STORAGE_PROVIDER: 'disabled',
      ATTACHMENT_ENABLED: 'false',
    });

    expect(storage).toBeInstanceOf(DisabledObjectStorage);
    await module.close();
  });

  it('给定已配置 OSS 且附件业务关闭，当模块启动，则仍提供共享 OSS Provider', async () => {
    const { module, storage } = await resolveStorage({
      OBJECT_STORAGE_PROVIDER: 'aliyun-oss',
      ATTACHMENT_ENABLED: 'false',
      OSS_ENDPOINT: 'https://oss.example',
      OSS_REGION: 'oss-cn-test',
      OSS_BUCKET: 'private-bucket',
      OSS_ACCESS_KEY_ID: 'test-key',
      OSS_ACCESS_KEY_SECRET: 'test-secret',
    });

    expect(storage).not.toBeInstanceOf(DisabledObjectStorage);
    await module.close();
  });

  it('给定显式关闭对象存储，当任意对象操作执行，则返回通用不可用错误', async () => {
    const { module, storage } = await resolveStorage({
      OBJECT_STORAGE_PROVIDER: 'disabled',
    });

    await expect(storage.readObject('avatar.png', 100)).rejects.toThrow('对象存储未启用');
    await module.close();
  });
});
