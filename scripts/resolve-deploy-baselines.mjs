import { appendFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function isTagRun(run) {
  return /^(?:refs\/tags\/)?v/.test(run.head_branch ?? '');
}

function isReleaseRun(run) {
  return isTagRun(run) || run.event === 'workflow_dispatch';
}

function successfulJobNames(jobs) {
  return new Set(jobs.filter((job) => job.conclusion === 'success').map((job) => job.name));
}

export function resolveDeployBaselines(records, currentSha, isAncestor) {
  const baselines = { backend: null, frontend: null, deployment: null };

  for (const { run, jobs } of records) {
    if (
      run.status !== 'completed' ||
      run.conclusion !== 'success' ||
      !isReleaseRun(run) ||
      !run.head_sha ||
      !isAncestor(run.head_sha, currentSha)
    ) {
      continue;
    }

    const successfulJobs = successfulJobNames(jobs);
    if (successfulJobs.has('deploy')) {
      // 旧版构建任务只生成 SCP 压缩包，首次切换需要重新发布两端。
      baselines.deployment ??= run.head_sha;
      baselines.backend ??= successfulJobs.has('build-backend-ghcr') ? run.head_sha : null;
      baselines.frontend ??= successfulJobs.has('build-frontend-ghcr') ? run.head_sha : null;
    }

    if (baselines.backend && baselines.frontend && baselines.deployment) break;
  }

  return baselines;
}

function isAncestorCommit(candidateSha, currentSha) {
  const result = spawnSync('git', ['merge-base', '--is-ancestor', candidateSha, currentSha], {
    stdio: 'ignore',
  });
  if (result.error) throw result.error;
  if (result.status === 1) return false;
  if (result.status !== 0) throw new Error(`无法判断发布基线是否属于当前提交：${candidateSha}`);
  return true;
}

async function fetchGitHubJson(url, token) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub API 请求失败：HTTP ${response.status}`);
  return response.json();
}

export async function loadDeployBaselines({ repository, currentSha, token, apiUrl }) {
  if (!repository || !currentSha || !token) {
    throw new Error('解析 Tag 发布基线需要 GitHub 仓库、提交 SHA 和 Actions Token');
  }

  const apiBase = (apiUrl || 'https://api.github.com').replace(/\/$/, '');
  const records = [];
  let page = 1;
  let baselines = { backend: null, frontend: null, deployment: null };

  while (!(baselines.backend && baselines.frontend && baselines.deployment)) {
    const query = new URLSearchParams({ status: 'completed', per_page: '100', page: String(page) });
    const runPage = await fetchGitHubJson(
      `${apiBase}/repos/${repository}/actions/workflows/deploy.yml/runs?${query}`,
      token,
    );
    const runs = runPage.workflow_runs ?? [];

    for (const run of runs) {
      if (run.status !== 'completed' || run.conclusion !== 'success' || !isReleaseRun(run)) continue;
      if (!isAncestorCommit(run.head_sha, currentSha)) continue;

      const jobsPage = await fetchGitHubJson(`${run.jobs_url}?per_page=100`, token);
      records.push({ run, jobs: jobsPage.jobs ?? [] });
      baselines = resolveDeployBaselines(records, currentSha, isAncestorCommit);
      if (baselines.backend && baselines.frontend && baselines.deployment) break;
    }

    if (runs.length < 100) break;
    page += 1;
  }

  return baselines;
}

async function main() {
  const baselines = await loadDeployBaselines({
    repository: process.env.GITHUB_REPOSITORY,
    currentSha: process.env.GITHUB_SHA,
    token: process.env.GITHUB_TOKEN,
    apiUrl: process.env.GITHUB_API_URL,
  });
  const output = Object.entries(baselines)
    .map(([component, sha]) => `${component}=${sha ?? ''}`)
    .join('\n');

  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `${output}\n`);
  }
  console.log(`最近成功部署基线：${output.replaceAll('\n', '，')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
