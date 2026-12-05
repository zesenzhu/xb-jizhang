import type { Response } from 'express';
import type { AuthService } from '../auth/auth.service';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../auth/auth.guard';
import { UserService } from './user.service';
import { UserController } from './user.controller';

describe('UserController', () => {
  it('给定当前密码校验成功，当修改密码，则撤销会话并清理两个认证 Cookie', async () => {
    const userService = {} as UserService;
    const authService = { changePassword: jest.fn().mockResolvedValue(undefined) };
    const response = { clearCookie: jest.fn() } as unknown as Response;
    const controller = new UserController(userService, authService as unknown as AuthService);

    await expect(
      controller.changePassword(
        { id: 'user-1' },
        { currentPassword: 'old-password', newPassword: 'new-password-123' },
        response,
      ),
    ).resolves.toBeNull();

    expect(authService.changePassword).toHaveBeenCalledWith('user-1', {
      currentPassword: 'old-password',
      newPassword: 'new-password-123',
    });
    expect(response.clearCookie).toHaveBeenNthCalledWith(
      1,
      ACCESS_TOKEN_COOKIE,
      expect.objectContaining({ httpOnly: true, path: '/' }),
    );
    expect(response.clearCookie).toHaveBeenNthCalledWith(
      2,
      REFRESH_TOKEN_COOKIE,
      expect.objectContaining({ httpOnly: true, path: '/api/auth' }),
    );
  });

  it('给定当前密码校验失败，当修改密码，则保留 Cookie 并返回错误', async () => {
    const authService = { changePassword: jest.fn().mockRejectedValue(new Error('invalid password')) };
    const response = { clearCookie: jest.fn() } as unknown as Response;
    const controller = new UserController(
      {} as UserService,
      authService as unknown as AuthService,
    );

    await expect(
      controller.changePassword(
        { id: 'user-1' },
        { currentPassword: 'wrong-password', newPassword: 'new-password-123' },
        response,
      ),
    ).rejects.toThrow('invalid password');
    expect(response.clearCookie).not.toHaveBeenCalled();
  });
});
