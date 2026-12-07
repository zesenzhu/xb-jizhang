import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const workflow = await readFile(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');

test('给定 GitHub Actions 安装后端依赖，当执行类型检查前，则先生成 Prisma Client', () => {
  assert.match(workflow, /DATABASE_URL: postgresql:\/\/ci:ci@localhost:5432\/ci\?schema=public/);
  assert.match(workflow, /run: pnpm --dir backend prisma:generate/);
});

test('给定 Prisma Client 生成步骤，当执行类型检查时，则生成步骤位于类型检查之前', () => {
  const generateIndex = workflow.indexOf('pnpm --dir backend prisma:generate');
  const typecheckIndex = workflow.indexOf('run: pnpm typecheck');

  assert.notEqual(generateIndex, -1);
  assert.notEqual(typecheckIndex, -1);
  assert.ok(generateIndex < typecheckIndex);
});

test('给定生产环境未配置 CORS_ORIGINS，当生成生产配置时，则使用记账正式域名默认值', () => {
  assert.match(
    workflow,
    /CORS_ORIGINS: \$\{\{ vars\.CORS_ORIGINS \|\| 'https:\/\/jizhang\.xiaobao\.work' \}\}/,
  );
  assert.doesNotMatch(workflow, /GitHub Environment 缺少 CORS_ORIGINS/);
});

test('给定 OSS Provider 被生产配置选中，当生成生产配置时，则无论附件开关如何都要求 OSS 参数和凭据', () => {
  assert.match(workflow, /ATTACHMENT_ENABLED: \$\{\{ vars\.ATTACHMENT_ENABLED \|\| 'false' \}\}/);
  assert.match(workflow, /OBJECT_STORAGE_PROVIDER: \$\{\{ vars\.OBJECT_STORAGE_PROVIDER \|\| 'aliyun-oss' \}\}/);
  assert.match(workflow, /OSS_INTERNAL_ENDPOINT: \$\{\{ vars\.OSS_INTERNAL_ENDPOINT \|\| '' \}\}/);
  assert.match(workflow, /OSS_ACCESS_KEY_ID: \$\{\{ secrets\.OSS_ACCESS_KEY_ID \}\}/);
  assert.match(workflow, /OSS_ACCESS_KEY_SECRET: \$\{\{ secrets\.OSS_ACCESS_KEY_SECRET \}\}/);
  assert.match(workflow, /对象存储使用 aliyun-oss，但 GitHub Environment 缺少 OSS_BUCKET/);
  assert.match(workflow, /OBJECT_STORAGE_PROVIDER=disabled 时 ATTACHMENT_ENABLED 必须为 false/);
  assert.match(workflow, /生产部署仅支持 OBJECT_STORAGE_PROVIDER=aliyun-oss 或 disabled/);
});

test('给定部署包已准备，当执行 SCP 上传时，则上传部署目录而不是不稳定的通配符路径', () => {
  assert.match(workflow, /test -n "\$\(find deployment-bundle -type f -print -quit\)"/);
  assert.match(workflow, /source: deployment-bundle\n/);
  assert.doesNotMatch(workflow, /source: deployment-bundle\/\*/);
});

test('给定部署包由 umask 077 创建，当执行 Docker SCP 上传时，则为临时包开放读取权限', () => {
  assert.match(workflow, /chmod 755 deployment-bundle/);
  assert.match(workflow, /find deployment-bundle -type f -exec chmod 644/);
});

test('给定发布应用镜像，当计算变更范围，则查询组件最近一次成功部署基线', () => {
  assert.match(workflow, /node scripts\/detect-deploy-scope\.mjs < \/dev\/null/);
  assert.match(workflow, /actions:\s*read/);
  assert.match(workflow, /node scripts\/resolve-deploy-baselines\.mjs/);
  assert.match(workflow, /backendPaths: pathsSince\(backendBase\)/);
  assert.match(workflow, /frontendPaths: pathsSince\(frontendBase\)/);
});

test('给定验证 Job 失败，当发布镜像时，则阻止部署 Job 运行', () => {
  assert.match(workflow, /needs: \[verify, detect, build-backend, build-frontend\]/);
  assert.match(workflow, /needs\.verify\.result == 'success'/);
});

test('给定组件没有任何成功发布记录，当计算 Tag 变更范围，则以空树作为比较基准', () => {
  assert.match(workflow, /git hash-object -t tree \/dev\/null/);
});

test('给定前后端镜像需要更新，当构建发布时，则推送 GHCR 并只用 SCP 传配置和脚本', () => {
  for (const app of ['backend', 'frontend']) {
    const build = workflow.split(`  build-${app}:\n`)[1].split(/\n  [a-z-]+:/)[0];
    assert.match(build, /packages: write/);
    assert.match(build, /registry: ghcr\.io/);
    assert.match(build, /push: true/);
    assert.ok(build.includes(`context: ./${app}`));
  }
  assert.doesNotMatch(workflow, /docker save|upload-artifact|download-artifact|tar\.gz/);
  assert.match(workflow, /envs: .*GHCR_OWNER,GHCR_USERNAME,GHCR_READ_TOKEN/);
  assert.doesNotMatch(workflow, /printf 'GHCR_READ_TOKEN=/);
});
