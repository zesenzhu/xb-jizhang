import { LedgerService } from '../ledger/ledger.service';
import { AiLedgerContextService } from './ai-ledger-context.service';

function ledger(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'ledger-1',
    name: '家庭账本',
    defaultCurrency: 'CNY',
    timezone: 'Asia/Shanghai',
    memberRole: 'OWNER',
    isArchived: false,
    ...overrides,
  };
}

function setup(result: unknown) {
  const ledgerService = {
    getDetail: jest.fn().mockResolvedValue(result),
  } as unknown as LedgerService;
  return new AiLedgerContextService(ledgerService);
}

describe('AiLedgerContextService', () => {
  it('给定活跃成员，当加载，则返回账本上下文和本月范围', async () => {
    const service = setup(ledger());
    const context = await service.load('user-1', 'ledger-1');
    expect(context).toMatchObject({
      id: 'ledger-1',
      name: '家庭账本',
      currency: 'CNY',
      timezone: 'Asia/Shanghai',
      role: 'OWNER',
    });
    expect(context.currentMonth.fromDate).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it('给定非活跃成员或不存在账本，当加载，则统一返回 40311', async () => {
    const service = setup(Promise.reject(new Error('not found')));
    await expect(service.load('user-1', 'ledger-1')).rejects.toMatchObject({
      code: 40311,
    });
  });

  it('给定归档账本，当加载，则拒绝', async () => {
    const service = setup(ledger({ isArchived: true }));
    await expect(service.load('user-1', 'ledger-1')).rejects.toMatchObject({
      code: 40311,
    });
  });

  it('给定备注开关，当生成提示词，则不包含账本 ID 并说明备注状态', async () => {
    const service = setup(ledger());
    const context = await service.load('user-1', 'ledger-1');
    const prompt = service.buildSystemPrompt(context, false);
    expect(prompt).toContain('家庭账本');
    expect(prompt).toContain('未允许读取账单备注');
    expect(prompt).not.toContain('ledger-1');
    expect(service.buildSystemPrompt(context, true)).toContain('已允许读取账单备注');
  });
});
