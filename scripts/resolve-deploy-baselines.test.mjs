import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDeployBaselines } from './resolve-deploy-baselines.mjs';

const currentSha = 'current-sha';

function run(headBranch, headSha, conclusion = 'success', event = 'push') {
  return {
    status: 'completed',
    conclusion,
    event,
    head_branch: headBranch,
    head_sha: headSha,
  };
}

function jobs({ backend = false, frontend = false, deploy = false, ghcr = true } = {}) {
  return [
    { name: ghcr ? 'build-backend-ghcr' : 'build-backend', conclusion: backend ? 'success' : 'skipped' },
    { name: ghcr ? 'build-frontend-ghcr' : 'build-frontend', conclusion: frontend ? 'success' : 'skipped' },
    { name: 'deploy', conclusion: deploy ? 'success' : 'skipped' },
  ];
}

test('给定上一个 Tag 测试失败而后续只部署后端，当解析各服务基线，则保留前端最近一次成功发布提交', () => {
  const records = [
    { run: run('refs/tags/v1.0.19', 'release-19', 'success'), jobs: jobs({ backend: true, deploy: true }) },
    { run: run('refs/tags/v1.0.18', 'release-18', 'failure'), jobs: jobs() },
    {
      run: run('refs/tags/v1.0.17', 'release-17', 'success'),
      jobs: jobs({ backend: true, frontend: true, deploy: true }),
    },
  ];
  const isAncestor = (candidate) => candidate !== 'unrelated-release';

  assert.deepEqual(resolveDeployBaselines(records, currentSha, isAncestor), {
    backend: 'release-19',
    frontend: 'release-17',
    deployment: 'release-19',
  });
});

test('给定更新的发布不在当前提交祖先链上，当解析基线，则跳过该发布并选择较早祖先', () => {
  const records = [
    {
      run: run('refs/tags/v2.0.0', 'unrelated-release', 'success'),
      jobs: jobs({ backend: true, frontend: true, deploy: true }),
    },
    {
      run: run('refs/tags/v1.0.17', 'release-17', 'success'),
      jobs: jobs({ backend: true, frontend: true, deploy: true }),
    },
  ];

  assert.deepEqual(resolveDeployBaselines(records, currentSha, (candidate) => candidate !== 'unrelated-release'), {
    backend: 'release-17',
    frontend: 'release-17',
    deployment: 'release-17',
  });
});

test('给定最近 Tag 没有成功部署记录，当解析基线，则从空基线重新发布', () => {
  const records = [
    { run: run('refs/tags/v1.0.18', 'release-18', 'failure'), jobs: jobs() },
  ];

  assert.deepEqual(resolveDeployBaselines(records, currentSha, () => true), {
    backend: null,
    frontend: null,
    deployment: null,
  });
});

test('给定只有旧版 SCP 部署成功，当首次切换 GHCR，则前后端都从空基线开始', () => {
  const records = [
    {
      run: run('v1.0.20', 'legacy-release'),
      jobs: jobs({ backend: true, frontend: true, deploy: true, ghcr: false }),
    },
  ];

  assert.deepEqual(resolveDeployBaselines(records, currentSha, () => true), {
    backend: null,
    frontend: null,
    deployment: 'legacy-release',
  });
});
