// AI 摘要 store：初始 unknown、就绪摘要与退出清理，且不保存 apiKey。

import assert from 'node:assert/strict';
import { useAiStore } from '../src/store/aiStore';

// 初始状态：未知，导航不提前显示或隐藏。
{
  const state = useAiStore.getState();
  assert.equal(state.status, 'unknown');
  assert.equal(state.enabled, false);
  assert.equal(state.hasConfig, false);
  assert.equal(state.model, null);
  assert.equal(state.consentAgreed, false);
  assert.equal(state.dataAccessEnabled, false);
  assert.equal(state.includeNotes, false);
  assert.equal(state.ledgerConsentAgreed, false);
  assert.equal('apiKey' in state, false);
}

// 读取摘要后进入 ready；只保存启用摘要，不保存 Key。
{
  useAiStore.getState().setSummary({
    enabled: true,
    hasConfig: true,
    model: 'deepseek-chat',
    consentAgreed: false,
    dataAccessEnabled: true,
    includeNotes: false,
    ledgerConsentAgreed: true,
  });
  const state = useAiStore.getState();
  assert.equal(state.status, 'ready');
  assert.equal(state.enabled, true);
  assert.equal(state.model, 'deepseek-chat');
  assert.equal(state.consentAgreed, false);
  assert.equal(state.dataAccessEnabled, true);
  assert.equal(state.includeNotes, false);
  assert.equal(state.ledgerConsentAgreed, true);
  assert.equal('apiKey' in state, false);
}

// 退出登录/切换账号：立即清空并隐藏入口，不回到 unknown 造成骨架闪烁。
{
  useAiStore.getState().clear();
  const state = useAiStore.getState();
  assert.equal(state.status, 'ready');
  assert.equal(state.enabled, false);
  assert.equal(state.hasConfig, false);
  assert.equal(state.model, null);
}

console.log('ai store contract passed');
