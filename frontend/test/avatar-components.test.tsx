import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Avatar } from '../src/components/common/Avatar';
import { ProfileView } from '../src/components/profile/ProfileView';

const fallback = renderToStaticMarkup(
  React.createElement(Avatar, {
    viewerUserId: null,
    targetUserId: 'user-1',
    avatar: null,
    name: '小宝',
    size: 'md',
  }),
);
assert.match(fallback, /aria-label="小宝的头像"/);
assert.match(fallback, />小<\/span>/, '没有头像时应显示用户首字，而不是破损图片');

const loading = renderToStaticMarkup(
  React.createElement(Avatar, {
    viewerUserId: 'viewer-1',
    targetUserId: 'user-1',
    avatar: { version: 'version-1' },
    name: '小宝',
    size: 'md',
  }),
);
assert.match(loading, /aria-label="小宝的头像"/);
assert.match(loading, /animate-spin/, '头像资源读取期间应显示加载状态');

const profile = renderToStaticMarkup(
  React.createElement(ProfileView, {
    user: {
      id: 'user-1',
      nickname: '小宝',
      username: 'xiaobao',
      avatar: null,
      createdAt: '2026-12-06T00:00:00.000Z',
    },
    entries: [],
    isLoggingOut: false,
    onLogout: () => undefined,
    onViewAvatar: () => undefined,
  }),
);
assert.match(profile, /查看头像/, '个人资料头像应提供可聚焦的查看入口');

console.log('avatar component contract passed');
