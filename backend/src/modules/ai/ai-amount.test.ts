import { formatYuan, parseYuanToCents } from './ai-amount';

describe('AI 金额格式化', () => {
  it('给定整数分，当格式化，则输出固定两位元字符串且不做浮点运算', () => {
    expect(formatYuan(0)).toBe('0.00');
    expect(formatYuan(1)).toBe('0.01');
    expect(formatYuan(123450)).toBe('1234.50');
    expect(formatYuan(-123450)).toBe('-1234.50');
  });

  it('给定最多两位小数的元字符串，当解析，则得到整数分', () => {
    expect(parseYuanToCents('1234.50')).toBe(123450);
    expect(parseYuanToCents('0.01')).toBe(1);
    expect(parseYuanToCents('12')).toBe(1200);
  });

  it('给定超过两位小数或非法输入，当解析，则返回 null', () => {
    expect(parseYuanToCents('1.234')).toBeNull();
    expect(parseYuanToCents('1.2.3')).toBeNull();
    expect(parseYuanToCents('-1')).toBeNull();
    expect(parseYuanToCents('abc')).toBeNull();
  });
});
