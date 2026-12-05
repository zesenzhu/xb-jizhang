import type { Response } from 'express';
import { UserAvatarController } from './user-avatar.controller';
import type { UserAvatarService } from './user-avatar.service';
import type { UserService } from '../user/user.service';

describe('UserAvatarController', () => {
  it('给定已授权头像读取，当 Controller 返回图片，则设置私有缓存和防嗅探响应头', async () => {
    const avatarService = {
      getOwnImage: jest.fn().mockResolvedValue({
        body: Buffer.from('image'),
        contentType: 'image/png',
      }),
    };
    const response = {
      status: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
    } as unknown as Response;
    const controller = new UserAvatarController(
      avatarService as unknown as UserAvatarService,
      {} as UserService,
    );

    await controller.getOwnImage(
      { id: 'user-1' },
      { size: 'thumbnail', version: 'version-1' },
      response,
    );

    expect(response.set).toHaveBeenCalledWith({
      'Content-Type': 'image/png',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    expect(response.send).toHaveBeenCalledWith(Buffer.from('image'));
  });

  it('给定头像激活请求，当 Controller 处理成功，则返回最新用户资料', async () => {
    const avatarService = { activate: jest.fn().mockResolvedValue(undefined) };
    const userService = {
      getMe: jest.fn().mockResolvedValue({ id: 'user-1', avatar: null }),
    };
    const controller = new UserAvatarController(
      avatarService as unknown as UserAvatarService,
      userService as unknown as UserService,
    );

    await expect(controller.activate({ id: 'user-1' }, { assetId: 'asset-1' })).resolves.toEqual({
      id: 'user-1',
      avatar: null,
    });
    expect(avatarService.activate).toHaveBeenCalledWith('user-1', 'asset-1');
    expect(userService.getMe).toHaveBeenCalledWith('user-1');
  });
});
