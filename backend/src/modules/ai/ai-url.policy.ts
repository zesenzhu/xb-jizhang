import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { AiConfig } from './ai.config';
import { AI_ERROR_CODES } from './ai.constants';
import { createAiError } from './ai.errors';
import type { AiResolvedTarget, ResolvedAddress } from './ai.types';

/** 归一化结果；url 用于取路径和主机，baseUrl 用于响应和保存。 */
export interface NormalizedBaseUrl {
  url: URL;
  baseUrl: string;
}

/** 地址安全校验的开关；生产由 AiConfig 强制关闭两个开发例外。 */
export interface AiAddressPolicyOptions {
  allowInsecureLocalhost: boolean;
  /**
   * 仅开发环境使用：允许本机代理（Clash/Surge 等）的 fake-IP 段 198.18.0.0/15。
   * 生产环境强制关闭；该网段本身不可路由，放开后仍由本机代理决定实际出口。
   */
  allowProxyFakeIps?: boolean;
}

/** 可注入的 DNS 查询函数；测试用替身避免真实解析。 */
export type AiDnsLookup = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<Array<{ address: string; family: number }>>;

const defaultLookup: AiDnsLookup = (hostname, options) => lookup(hostname, options);

// 汇总所有非公网段；任一解析结果命中即整体拒绝，宁可误杀企业网关也不放行内网目标。
const blockedAddresses = new BlockList();

// IPv4：保留、私有、回环、链路本地、共享地址、文档和组播地址。
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv4');
}

// IPv6：未指定、回环、唯一本地、链路本地、组播、文档、NAT64、IPv4 映射和隧道地址。
for (const [network, prefix] of [
  ['::', 96],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['64:ff9b::', 96],
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv6');
}

/** 去掉 IPv6 方括号、末尾点和大小写差异，供地址段判断和 DNS 查询复用。 */
export function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
}

/** 仅识别 localhost、127.0.0.1 和 ::1；.localhost 子域也视为本机。 */
export function isLocalHostname(hostname: string): boolean {
  const normalized = normalizeHostname(hostname);
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '127.0.0.1' ||
    normalized === '::1'
  );
}

/** Clash/Surge 的 fake-IP 段；只在开发环境用于本机代理联调。 */
function isProxyFakeIp(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [first, second] = address.split('.').map(Number);
  return first === 198 && (second === 18 || second === 19);
}

/**
 * 判断地址是否禁止访问。
 *
 * 无效地址按不可访问处理；IPv4 映射 IPv6 先取内嵌 IPv4 再判断，防止绕过网段规则。
 */
export function isBlockedAddress(
  address: string,
  options: { allowProxyFakeIps?: boolean } = {},
): boolean {
  const family = isIP(address);
  if (family === 4) {
    if (options.allowProxyFakeIps && isProxyFakeIp(address)) return false;
    return blockedAddresses.check(address, 'ipv4');
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    // IPv4 映射地址按内嵌 IPv4 判断，避免只检查外层 IPv6 段。
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (isIP(mapped) === 4) {
        if (options.allowProxyFakeIps && isProxyFakeIp(mapped)) return false;
        return blockedAddresses.check(mapped, 'ipv4');
      }
    }
    return blockedAddresses.check(address, 'ipv6');
  }
  return true;
}

/**
 * 主机名/字面量 IP 的第一道校验。
 *
 * 本机、`.local`、`.internal` 和云元数据名称直接拒绝；域名解析结果由
 * resolveTargetAddresses 继续校验，因为这里拿不到最终地址。
 */
function assertHostnameSafety(
  hostname: string,
  options: AiAddressPolicyOptions,
): void {
  const normalized = normalizeHostname(hostname);
  if (!normalized) throw createAiError(AI_ERROR_CODES.INVALID_BASE_URL);

  if (isLocalHostname(normalized)) {
    if (!options.allowInsecureLocalhost) {
      throw createAiError(AI_ERROR_CODES.UNSAFE_BASE_URL);
    }
    return;
  }

  if (
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized === 'metadata.google.internal'
  ) {
    throw createAiError(AI_ERROR_CODES.UNSAFE_BASE_URL);
  }

  const family = isIP(normalized);
  if (
    family !== 0 &&
    isBlockedAddress(normalized, {
      allowProxyFakeIps: options.allowProxyFakeIps,
    })
  ) {
    throw createAiError(AI_ERROR_CODES.UNSAFE_BASE_URL);
  }
}

/**
 * 归一化 Base URL。
 *
 * 只允许 HTTPS；开发环境可显式允许 localhost/127.0.0.1/[::1] 的 HTTP。
 * 空路径补 /v1，已有路径原样保留，避免重复拼版本段。
 */
export function normalizeBaseUrl(
  raw: string,
  options: AiAddressPolicyOptions,
): NormalizedBaseUrl {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw createAiError(AI_ERROR_CODES.INVALID_BASE_URL);
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw createAiError(AI_ERROR_CODES.INVALID_BASE_URL);
  }

  const isHttps = url.protocol === 'https:';
  const isHttp = url.protocol === 'http:';
  if (!isHttps && !(isHttp && options.allowInsecureLocalhost && isLocalHostname(url.hostname))) {
    throw createAiError(AI_ERROR_CODES.UNSAFE_BASE_URL);
  }
  // 凭证、查询串和片段容易被日志或代理记录，也不属于 Base URL 的语义。
  if (url.username || url.password || url.search || url.hash) {
    throw createAiError(AI_ERROR_CODES.INVALID_BASE_URL);
  }

  assertHostnameSafety(url.hostname, options);

  // 只允许一个稳定路径前缀；空路径补 /v1，已有路径不重复拼版本段。
  let path = url.pathname.replace(/\/+$/, '');
  if (!path) path = '/v1';
  if (!path.startsWith('/')) path = `/${path}`;

  const baseUrl = `${url.protocol}//${url.host}${path}`;
  return { url: new URL(baseUrl), baseUrl };
}

/** DNS 查询兜底超时；避免系统 resolver 长期挂起占住请求。 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('dns timeout')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 解析并校验目标地址。
 *
 * - 字面量 IP 直接校验；
 * - 域名解析 A/AAAA，任一结果为非公网地址即拒绝；
 * - 解析结果固定返回，连接时不得重新解析，防止 DNS 重绑定。
 */
export async function resolveTargetAddresses(
  hostname: string,
  options: AiAddressPolicyOptions,
  lookupFn: AiDnsLookup = defaultLookup,
): Promise<ResolvedAddress[]> {
  const normalized = normalizeHostname(hostname);
  const family = isIP(normalized);
  if (family === 4 || family === 6) {
    assertHostnameSafety(normalized, options);
    return [{ address: normalized, family: family === 4 ? 4 : 6 }];
  }

  if (isLocalHostname(normalized) && !options.allowInsecureLocalhost) {
    throw createAiError(AI_ERROR_CODES.UNSAFE_BASE_URL);
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await withTimeout(
      lookupFn(normalized, { all: true, verbatim: true }),
      5_000,
    );
  } catch {
    throw createAiError(AI_ERROR_CODES.UNRESOLVABLE_BASE_URL);
  }

  if (!resolved.length) {
    throw createAiError(AI_ERROR_CODES.UNRESOLVABLE_BASE_URL);
  }

  // 本机开发例外只对明确的本机名生效，普通域名解析到回环仍按内网拒绝。
  const localAllowed = options.allowInsecureLocalhost && isLocalHostname(normalized);
  const addresses: ResolvedAddress[] = resolved.map((item) => {
    if (item.family !== 4 && item.family !== 6) {
      throw createAiError(AI_ERROR_CODES.UNRESOLVABLE_BASE_URL);
    }
    if (
      !localAllowed &&
      isBlockedAddress(item.address, {
        allowProxyFakeIps: options.allowProxyFakeIps,
      })
    ) {
      throw createAiError(AI_ERROR_CODES.UNSAFE_BASE_URL);
    }
    return { address: item.address, family: item.family };
  });

  return addresses;
}

/** 把用户输入的 Base URL 转为可连接目标；解析失败或地址不安全时抛业务异常。 */
@Injectable()
export class AiUrlPolicy {
  constructor(private readonly config: AiConfig) {}

  /** 归一化并解析地址，返回连接层必须固定使用的 IP 列表。 */
  async resolve(baseUrl: string): Promise<AiResolvedTarget> {
    const policyOptions: AiAddressPolicyOptions = {
      allowInsecureLocalhost: this.config.allowInsecureLocalhost,
      allowProxyFakeIps: this.config.allowProxyFakeIps,
    };
    const normalized = normalizeBaseUrl(baseUrl, policyOptions);
    const addresses = await resolveTargetAddresses(
      normalized.url.hostname,
      policyOptions,
      defaultLookup,
    );

    const hostname = normalizeHostname(normalized.url.hostname);
    const port = normalized.url.port
      ? Number(normalized.url.port)
      : normalized.url.protocol === 'https:'
        ? 443
        : 80;

    return {
      baseUrl: normalized.baseUrl,
      protocol: normalized.url.protocol === 'https:' ? 'https:' : 'http:',
      hostname,
      port,
      pathPrefix: normalized.url.pathname,
      addresses,
    };
  }
}
