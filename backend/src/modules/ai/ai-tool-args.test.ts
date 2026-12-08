import { AiToolArgumentError } from './ai-tool.types';
import { parseSearchArgs, resolveToolRange } from './ai-tool-args';

const context = { timezone: 'Asia/Shanghai', today: '2026-12-08' };

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
    throw new Error('expected tool argument error');
  } catch (error) {
    expect(error).toBeInstanceOf(AiToolArgumentError);
    expect(error).toMatchObject({ code });
  }
}

describe('resolveToolRange', () => {
  it('给定本月，当解析，则使用账本时区的自然月', () => {
    const range = resolveToolRange({ range: 'current_month' }, context);
    expect(range.fromDate).toBe('2026-12-01');
    expect(range.toDate).toBe('2026-12-31');
    expect(range.timezone).toBe('Asia/Shanghai');
  });

  it('给定最近 30 天，当解析，则从今天往前 29 天', () => {
    const range = resolveToolRange({ range: 'last_30_days' }, context);
    expect(range.fromDate).toBe('2026-11-09');
    expect(range.toDate).toBe('2026-12-08');
  });

  it('给定未来开始日期，当解析，则返回未来范围错误', () => {
    expectCode(
      () =>
        resolveToolRange(
          { range: 'custom', fromDate: '2026-12-09', toDate: '2026-12-10' },
          context,
        ),
      'FUTURE_RANGE',
    );
  });

  it('给定跨越未来的自定义范围，当解析，则结束截到今天', () => {
    const range = resolveToolRange(
      { range: 'custom', fromDate: '2026-12-01', toDate: '2026-12-31' },
      context,
    );
    expect(range.toDate).toBe('2026-12-08');
  });

  it('给定非 custom 却传日期，当解析，则拒绝', () => {
    expectCode(
      () =>
        resolveToolRange(
          { range: 'current_month', fromDate: '2026-12-01' },
          context,
        ),
      'INVALID_ARGUMENT',
    );
  });
});

describe('parseSearchArgs', () => {
  it('给定金额区间和条数，当解析，则转为整数分并限制 1–20', () => {
    const args = parseSearchArgs(
      {
        range: 'current_month',
        minAmountYuan: '500.00',
        maxAmountYuan: '1200.50',
        limit: 10,
      },
      context,
    );
    expect(args.minAmountCents).toBe(50_000);
    expect(args.maxAmountCents).toBe(120_050);
    expect(args.limit).toBe(10);
  });

  it('给定反向金额区间或超限条数，当解析，则拒绝', () => {
    expectCode(
      () =>
        parseSearchArgs(
          { range: 'current_month', minAmountYuan: '100', maxAmountYuan: '10' },
          context,
        ),
      'INVALID_ARGUMENT',
    );
    expectCode(
      () => parseSearchArgs({ range: 'current_month', limit: 21 }, context),
      'INVALID_ARGUMENT',
    );
  });

  it('给定未知字段，当解析，则拒绝，避免模型注入账本或 SQL 参数', () => {
    expectCode(
      () =>
        parseSearchArgs(
          { range: 'current_month', ledgerId: 'other' },
          context,
        ),
      'INVALID_ARGUMENT',
    );
  });
});
