import { toAvatarDescriptor, toLedgerAvatarDescriptor } from './auth.types';

describe('toAvatarDescriptor', () => {
  it('给定 READY 头像资源，则只返回不具备授权含义的版本描述', () => {
    expect(toAvatarDescriptor({ version: 'avatar-version', status: 'READY' })).toEqual({
      version: 'avatar-version',
    });
  });

  it.each([null, undefined, { version: 'pending-version', status: 'PENDING' }])(
    '给定无头像或未就绪资源 %s，则返回 null',
    (asset) => {
      expect(toAvatarDescriptor(asset)).toBeNull();
    },
  );
});

describe('toLedgerAvatarDescriptor', () => {
  it('给定用户在目标账本仍为活跃成员，则返回头像版本', () => {
    expect(
      toLedgerAvatarDescriptor(
        { version: 'avatar-version', status: 'READY' },
        [{ ledgerId: 'ledger-1' }],
        'ledger-1',
      ),
    ).toEqual({ version: 'avatar-version' });
  });

  it('给定历史交易用户已离开目标账本，则隐藏头像版本', () => {
    expect(
      toLedgerAvatarDescriptor(
        { version: 'avatar-version', status: 'READY' },
        [{ ledgerId: 'ledger-2' }],
        'ledger-1',
      ),
    ).toBeNull();
  });
});
