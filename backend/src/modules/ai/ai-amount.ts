import { Temporal } from '@js-temporal/polyfill';

/** 把整数分格式化为模型可见的固定两位元字符串，不使用浮点运算。 */
export function formatYuan(cents: number): string {
  const safe = Number.isSafeInteger(cents) ? cents : 0;
  const sign = safe < 0 ? '-' : '';
  const absolute = Math.abs(safe);
  const yuan = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0');
  return `${sign}${yuan}.${fraction}`;
}

/** 解析最多两位小数的元字符串为整数分；非法或溢出返回 null。 */
export function parseYuanToCents(value: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const yuan = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  const cents = yuan * 100 + fraction;
  return Number.isSafeInteger(cents) ? cents : null;
}

/** 把 ISO 时间转为账本时区的本地日期 YYYY-MM-DD，避免模型使用浏览器时区。 */
export function formatLocalDate(iso: string, timezone: string): string {
  return Temporal.Instant.from(iso)
    .toZonedDateTimeISO(timezone)
    .toPlainDate()
    .toString();
}
