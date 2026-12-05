import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import OSS from 'ali-oss';
import { AliyunOssObjectStorage } from './aliyun-oss-object-storage';
import { S3ObjectStorage } from './s3-object-storage';

describe('ObjectStorage adapters', () => {
  const s3Options = {
    operationEndpoint: 'http://minio:9000',
    signingEndpoint: 'http://localhost:9000',
    region: 'us-east-1',
    bucket: 'private-bucket',
    accessKeyId: 'test-key',
    secretAccessKey: 'test-secret',
    forcePathStyle: true,
  };

  afterEach(() => jest.restoreAllMocks());

  it('给定 S3 对象小于上限，当读取和写入完整对象，则使用 GetObject 与 PutObject 命令', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (command) => {
      if (command instanceof GetObjectCommand) {
        const body = {
          async *[Symbol.asyncIterator]() {
            yield Buffer.from('avatar');
          },
        };
        return { Body: body, ContentType: 'image/png', ContentLength: 6 } as never;
      }
      return {} as never;
    });
    const storage = new S3ObjectStorage(s3Options);

    const object = await storage.readObject('avatar.png', 32);
    await storage.putObject('avatar-copy.png', object.body, 'image/png');

    expect(object).toEqual({ body: Buffer.from('avatar'), contentType: 'image/png' });
    expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
    expect(send.mock.calls[1][0]).toBeInstanceOf(PutObjectCommand);
    expect((send.mock.calls[1][0] as PutObjectCommand).input.ContentType).toBe('image/png');
  });

  it('给定 S3 对象流超过读取上限，当读取完整对象，则中止读取', async () => {
    jest.spyOn(S3Client.prototype, 'send').mockImplementation(async () => {
      const body = {
        async *[Symbol.asyncIterator]() {
          yield Buffer.alloc(4);
          yield Buffer.alloc(4);
        },
      };
      return { Body: body, ContentType: 'image/png' } as never;
    });
    const storage = new S3ObjectStorage(s3Options);

    await expect(storage.readObject('avatar.png', 5)).rejects.toThrow('对象大小超过读取限制');
  });

  it('给定阿里云 OSS 对象，当读取和写入完整对象，则限制下载范围并设置 MIME', async () => {
    const get = jest.spyOn(OSS.prototype, 'get').mockResolvedValue({
      content: Buffer.from('avatar'),
      res: { headers: { 'content-type': 'image/png' } },
    } as never);
    const put = jest.spyOn(OSS.prototype, 'put').mockResolvedValue({} as never);
    const storage = new AliyunOssObjectStorage({
      operationEndpoint: 'https://oss-internal.example',
      signingEndpoint: 'https://oss.example',
      region: 'oss-cn-test',
      bucket: 'private-bucket',
      accessKeyId: 'test-key',
      accessKeySecret: 'test-secret',
    });

    await expect(storage.readObject('avatar.png', 32)).resolves.toEqual({
      body: Buffer.from('avatar'),
      contentType: 'image/png',
    });
    await storage.putObject('avatar-copy.png', Buffer.from('avatar'), 'image/png');

    expect(get).toHaveBeenCalledWith('avatar.png', { headers: { Range: 'bytes=0-32' } });
    expect(put).toHaveBeenCalledWith('avatar-copy.png', Buffer.from('avatar'), {
      headers: { 'Content-Type': 'image/png' },
    });
  });
});
