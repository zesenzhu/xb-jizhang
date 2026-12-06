import assert from 'node:assert/strict';
import { avatarCacheKey } from '../src/lib/offline/storage';

const ownThumbnail = avatarCacheKey('viewer-1', 'own', 'viewer-1', 'version-1', 'thumbnail');
const ownOriginal = avatarCacheKey('viewer-1', 'own', 'viewer-1', 'version-1', 'original');
const memberThumbnail = avatarCacheKey(
  'viewer-1',
  'ledger:ledger-1',
  'member-1',
  'version-1',
  'thumbnail',
);

assert.notEqual(ownThumbnail, ownOriginal);
assert.notEqual(ownThumbnail, memberThumbnail);
assert.match(ownThumbnail, /viewer-1:avatar:own:target:viewer-1:version:version-1:size:thumbnail/);
assert.match(memberThumbnail, /ledger:ledger-1/);

console.log('avatar cache contract passed');
