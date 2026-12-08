/**
 * 应用版本。
 *
 * 构建时由 next.config.ts 注入：
 * - 发布流水线在 tag 构建时使用 tag 名（例如 v2.1.0）；
 * - 普通构建回退 frontend/package.json 的 version。
 * 运行期不读取环境变量，避免同一镜像在不同实例显示不同版本。
 */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.0.0';

/** 版本来源：tag 表示本次构建来自发布标签，package 表示来自 package.json。 */
export const APP_VERSION_SOURCE: 'tag' | 'package' =
  process.env.NEXT_PUBLIC_APP_VERSION_SOURCE === 'tag' ? 'tag' : 'package';

/** 统一展示为 v 前缀；tag 本身已带 v 时不再重复。 */
export function formatVersionLabel(version: string = APP_VERSION): string {
  const trimmed = version.trim();
  if (trimmed.length === 0) return 'v0.0.0';
  return trimmed.startsWith('v') ? trimmed : `v${trimmed}`;
}

export const APP_VERSION_LABEL = formatVersionLabel();
