import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NextConfig } from 'next';

/**
 * 本地前端连生产接口时走同源代理。
 *
 * 生产 Cookie 是 `SameSite=Lax`，浏览器从 `localhost:8090` 直连
 * `https://jizhang.xiaobao.work/api` 属于跨站请求，登录态不会被带上。
 * 因此由 Next 开发服务器把 `/api/*` 转发到生产域名，浏览器始终认为自己在同源请求。
 */
const apiProxyTarget = process.env.DEV_API_PROXY_TARGET?.trim();

/**
 * 版本来源：发布流水线在 tag 构建时传入 APP_VERSION（值即 tag 名），
 * 其余情况回退 frontend/package.json 的 version。
 * 通过 `env` 内联给客户端，构建完成后版本固定，运行期不再读取环境变量。
 */
const packageJson = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
) as { version: string };
const tagVersion = process.env.APP_VERSION?.trim();
const appVersion = tagVersion && tagVersion.length > 0 ? tagVersion : packageJson.version;
const appVersionSource = tagVersion && tagVersion.length > 0 ? 'tag' : 'package';

const nextConfig: NextConfig = {
  output: 'standalone',
  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
    NEXT_PUBLIC_APP_VERSION_SOURCE: appVersionSource,
  },
  async rewrites() {
    if (!apiProxyTarget) return [];
    return [
      {
        source: '/api/:path*',
        destination: `${apiProxyTarget.replace(/\/$/, '')}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
