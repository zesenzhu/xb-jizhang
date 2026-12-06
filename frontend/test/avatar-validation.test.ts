import assert from 'node:assert/strict';
import {
  USER_AVATAR_MAX_BYTES,
  cropAvatarFile,
  validateAvatarFile,
} from '../src/lib/bill/avatar-validation';

assert.equal(validateAvatarFile({ type: 'image/jpeg', size: 1024 }), null);
assert.equal(validateAvatarFile({ type: 'image/png', size: 1024 }), null);
assert.equal(validateAvatarFile({ type: 'image/webp', size: 1024 }), null);
assert.equal(validateAvatarFile({ type: 'image/svg+xml', size: 1024 }), '仅支持 JPEG、PNG 或 WebP 图片');
assert.equal(validateAvatarFile({ type: 'image/jpeg', size: 0 }), '图片内容为空，无法上传');
assert.equal(
  validateAvatarFile({ type: 'image/jpeg', size: USER_AVATAR_MAX_BYTES + 1 }),
  '头像不能超过 2 MB',
);

void (async () => {
  await assert.rejects(
    cropAvatarFile(new Blob(['image'], { type: 'image/jpeg' })),
    /只能在浏览器中进行/,
  );
  console.log('avatar validation passed');
})();
