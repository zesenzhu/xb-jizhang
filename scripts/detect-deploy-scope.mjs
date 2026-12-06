import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BACKEND_PREFIXES = ['backend/'];
const FRONTEND_PREFIXES = ['frontend/'];
const DEPLOYMENT_PREFIXES = [
  '.github/workflows/',
  'docker/',
  'scripts/backup-prod.sh',
  'scripts/deploy-prod.sh',
  'docker-compose.prod.yml',
  '.env.production.example',
];

function startsWithAny(path, prefixes) {
  return prefixes.some((prefix) => path === prefix || path.startsWith(prefix));
}

export function getDeployScope(paths, forceAll = false, forceDeploy = false) {
  const changedPaths = paths.map((path) => path.trim()).filter(Boolean);
  const backend = forceAll || changedPaths.some((path) => startsWithAny(path, BACKEND_PREFIXES));
  const frontend = forceAll || changedPaths.some((path) => startsWithAny(path, FRONTEND_PREFIXES));
  const deployment = forceAll || forceDeploy || changedPaths.some((path) => startsWithAny(path, DEPLOYMENT_PREFIXES));

  return {
    backend,
    frontend,
    deployment,
    shouldDeploy: backend || frontend || deployment,
  };
}

export function getDeployScopeFromBaselines(
  { backendPaths = [], frontendPaths = [], deploymentPaths = [] },
  forceAll = false,
  forceDeploy = false,
) {
  const backend = forceAll || backendPaths.some((path) => startsWithAny(path, BACKEND_PREFIXES));
  const frontend = forceAll || frontendPaths.some((path) => startsWithAny(path, FRONTEND_PREFIXES));
  const deployment =
    forceAll ||
    forceDeploy ||
    deploymentPaths.some((path) => startsWithAny(path, DEPLOYMENT_PREFIXES));

  return {
    backend,
    frontend,
    deployment,
    shouldDeploy: backend || frontend || deployment,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const input = readFileSync(0, 'utf8');
  const forceAll = process.env.FORCE_ALL === 'true';
  const forceDeploy = process.env.FORCE_DEPLOY === 'true';
  const scope =
    process.env.DEPLOY_BASELINE_MODE === 'true'
      ? getDeployScopeFromBaselines(JSON.parse(input), forceAll, forceDeploy)
      : getDeployScope(input.split('\n'), forceAll, forceDeploy);
  const output = process.env.GITHUB_OUTPUT;

  if (output) {
    const lines = Object.entries(scope).map(([key, value]) => `${key}=${value}`);
    await import('node:fs/promises').then(({ appendFile }) => appendFile(output, `${lines.join('\n')}\n`));
  }

  console.log(JSON.stringify(scope));
}
