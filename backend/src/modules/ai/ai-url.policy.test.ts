import { AI_ERROR_CODES } from './ai.constants';
import { AiProxyException } from './ai.errors';
import {
  isBlockedAddress,
  normalizeBaseUrl,
  resolveTargetAddresses,
} from './ai-url.policy';

async function expectCode(
  promise: Promise<unknown>,
  code: number,
): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

function expectSyncCode(fn: () => unknown, code: number): void {
  try {
    fn();
    throw new Error('expected to throw');
  } catch (error) {
    expect(error).toBeInstanceOf(AiProxyException);
    expect(error).toMatchObject({ code });
  }
}

describe('normalizeBaseUrl', () => {
  it('给定没有路径的 HTTPS 地址，当归一化，则补 /v1 并去除末尾斜杠', () => {
    expect(
      normalizeBaseUrl(' https://api.example.com/ ', {
        allowInsecureLocalhost: false,
      }).baseUrl,
    ).toBe('https://api.example.com/v1');
  });

  it('给定已有路径，当归一化，则保留路径且不重复拼版本段', () => {
    expect(
      normalizeBaseUrl('https://api.example.com/openai/v1/', {
        allowInsecureLocalhost: false,
      }).baseUrl,
    ).toBe('https://api.example.com/openai/v1');
  });

  it('给定查询串、片段或账号密码，当归一化，则拒绝', () => {
    for (const value of [
      'https://api.example.com/v1?x=1',
      'https://api.example.com/v1#x',
      'https://user:pass@api.example.com/v1',
    ]) {
      expectSyncCode(
        () => normalizeBaseUrl(value, { allowInsecureLocalhost: false }),
        AI_ERROR_CODES.INVALID_BASE_URL,
      );
    }
  });

  it('给定生产环境的本机 HTTP 地址，当归一化，则拒绝', () => {
    expectSyncCode(
      () =>
        normalizeBaseUrl('http://localhost:8000', {
          allowInsecureLocalhost: false,
        }),
      AI_ERROR_CODES.UNSAFE_BASE_URL,
    );
  });

  it('给定开发环境显式允许本机 HTTP，当归一化，则允许 127.0.0.1', () => {
    expect(
      normalizeBaseUrl('http://127.0.0.1:8000', {
        allowInsecureLocalhost: true,
      }).baseUrl,
    ).toBe('http://127.0.0.1:8000/v1');
  });

  it('给定公网 HTTP 地址，当归一化，则仍然拒绝，不受本机开关影响', () => {
    expectSyncCode(
      () =>
        normalizeBaseUrl('http://api.example.com/v1', {
          allowInsecureLocalhost: true,
        }),
      AI_ERROR_CODES.UNSAFE_BASE_URL,
    );
  });

  it('给定内网字面量 IP，当归一化，则拒绝', () => {
    expectSyncCode(
      () => normalizeBaseUrl('https://10.0.0.8/v1', { allowInsecureLocalhost: false }),
      AI_ERROR_CODES.UNSAFE_BASE_URL,
    );
  });
});

describe('isBlockedAddress', () => {
  it('给定私有、回环、链路本地和元数据地址，当判断，则视为不可访问', () => {
    for (const address of [
      '10.1.2.3',
      '127.0.0.1',
      '169.254.169.254',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
    ]) {
      expect(isBlockedAddress(address)).toBe(true);
    }
  });

  it('给定公网 IPv4 和 IPv6，当判断，则允许', () => {
    expect(isBlockedAddress('8.8.8.8')).toBe(false);
    expect(isBlockedAddress('2001:4860:4860::8888')).toBe(false);
  });

  it('给定本机代理 fake-IP，当默认判断，则拒绝；开发放行后则允许', () => {
    expect(isBlockedAddress('198.18.0.10')).toBe(true);
    expect(
      isBlockedAddress('198.18.0.10', { allowProxyFakeIps: true }),
    ).toBe(false);
    expect(
      isBlockedAddress('198.19.255.1', { allowProxyFakeIps: true }),
    ).toBe(false);
  });
});

describe('resolveTargetAddresses', () => {
  it('给定域名解析为多个公网地址，当解析，则全部返回并固定', async () => {
    const addresses = await resolveTargetAddresses(
      'api.example.com',
      { allowInsecureLocalhost: false },
      async () => [
        { address: '8.8.8.8', family: 4 },
        { address: '2001:4860:4860::8888', family: 6 },
      ],
    );
    expect(addresses).toEqual([
      { address: '8.8.8.8', family: 4 },
      { address: '2001:4860:4860::8888', family: 6 },
    ]);
  });

  it('给定解析结果混有内网地址，当解析，则整体拒绝', async () => {
    await expectCode(
      resolveTargetAddresses(
        'api.example.com',
        { allowInsecureLocalhost: false },
        async () => [
          { address: '8.8.8.8', family: 4 },
          { address: '10.0.0.1', family: 4 },
        ],
      ),
      AI_ERROR_CODES.UNSAFE_BASE_URL,
    );
  });

  it('给定域名没有解析结果，当解析，则返回不可解析', async () => {
    await expectCode(
      resolveTargetAddresses(
        'api.example.com',
        { allowInsecureLocalhost: false },
        async () => [],
      ),
      AI_ERROR_CODES.UNRESOLVABLE_BASE_URL,
    );
  });

  it('给定 DNS 查询失败，当解析，则返回不可解析', async () => {
    await expectCode(
      resolveTargetAddresses(
        'api.example.com',
        { allowInsecureLocalhost: false },
        async () => {
          throw new Error('ENOTFOUND');
        },
      ),
      AI_ERROR_CODES.UNRESOLVABLE_BASE_URL,
    );
  });

  it('给定本机代理 fake-IP，当开发环境放行，则允许解析结果', async () => {
    const addresses = await resolveTargetAddresses(
      'cn.example.com',
      { allowInsecureLocalhost: false, allowProxyFakeIps: true },
      async () => [{ address: '198.18.0.10', family: 4 }],
    );
    expect(addresses).toEqual([{ address: '198.18.0.10', family: 4 }]);
  });

  it('给定开发环境本机地址，当解析，则允许回环结果', async () => {
    const addresses = await resolveTargetAddresses(
      'localhost',
      { allowInsecureLocalhost: true },
      async () => [{ address: '127.0.0.1', family: 4 }],
    );
    expect(addresses).toEqual([{ address: '127.0.0.1', family: 4 }]);
  });

  it('给定生产环境本机地址，当解析，则拒绝', async () => {
    await expectCode(
      resolveTargetAddresses(
        'localhost',
        { allowInsecureLocalhost: false },
        async () => [{ address: '127.0.0.1', family: 4 }],
      ),
      AI_ERROR_CODES.UNSAFE_BASE_URL,
    );
  });
});
