import { userAvatarMimeTypeForImageFormat } from './user-avatar.constants';

describe('userAvatarMimeTypeForImageFormat', () => {
  it.each([
    ['jpeg', 'image/jpeg'],
    ['png', 'image/png'],
    ['webp', 'image/webp'],
  ])('给定 Sharp 解码格式 %s，则映射为 %s', (format, expected) => {
    expect(userAvatarMimeTypeForImageFormat(format)).toBe(expected);
  });

  it.each([undefined, 'gif', 'svg', 'tiff'])(
    '给定不支持的 Sharp 解码格式 %s，则返回 null',
    (format) => {
      expect(userAvatarMimeTypeForImageFormat(format)).toBeNull();
    },
  );
});
