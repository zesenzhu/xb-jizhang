import { validateSync } from 'class-validator';
import { UpdateUserDto } from './update-user.dto';

describe('UpdateUserDto', () => {
  it('给定未传头像字段的资料更新，则通过校验', () => {
    const dto = Object.assign(new UpdateUserDto(), { nickname: '小宝' });

    expect(validateSync(dto)).toHaveLength(0);
  });

  it.each([null, 'https://example.com/avatar.png'])(
    '给定旧 avatar 字段 %s，则拒绝并提示使用头像资源接口',
    (avatar) => {
      const dto = Object.assign(new UpdateUserDto(), { avatar });

      expect(validateSync(dto).map((error) => error.constraints)).toEqual([
        { avatarMustNotBeProvided: '头像请使用头像资源接口修改' },
      ]);
    },
  );
});
