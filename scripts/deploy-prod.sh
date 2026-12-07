#!/usr/bin/env sh
set -eu

SCRIPT_DIRECTORY=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ -f "$SCRIPT_DIRECTORY/docker-compose.prod.yml" ]; then
  ROOT_DIRECTORY=$SCRIPT_DIRECTORY
else
  ROOT_DIRECTORY=$(CDPATH= cd -- "$SCRIPT_DIRECTORY/.." && pwd)
fi
PRODUCTION_ENV_FILE=${PRODUCTION_ENV_FILE:-"$ROOT_DIRECTORY/production.env"}
PRODUCTION_ENV_CANDIDATE_FILE=${PRODUCTION_ENV_CANDIDATE_FILE:-"$ROOT_DIRECTORY/production.env.new"}
RELEASE_ENV_FILE=${RELEASE_ENV_FILE:-"$ROOT_DIRECTORY/release.env"}
COMPOSE_FILE=${COMPOSE_FILE:-"$ROOT_DIRECTORY/docker-compose.prod.yml"}
RELEASE_TAG=${RELEASE_TAG:?RELEASE_TAG is required}
BACKEND_CHANGED=${BACKEND_CHANGED:-false}
FRONTEND_CHANGED=${FRONTEND_CHANGED:-false}
DEPLOYMENT_CHANGED=${DEPLOYMENT_CHANGED:-false}
CONFIG_CHANGED=false

if [ -f "$PRODUCTION_ENV_CANDIDATE_FILE" ]; then
  chmod 600 "$PRODUCTION_ENV_CANDIDATE_FILE"
  if [ ! -f "$PRODUCTION_ENV_FILE" ] || ! cmp -s "$PRODUCTION_ENV_CANDIDATE_FILE" "$PRODUCTION_ENV_FILE"; then
    CONFIG_CHANGED=true
  fi
  PRODUCTION_ENV_FILE="$PRODUCTION_ENV_CANDIDATE_FILE"
elif [ ! -f "$PRODUCTION_ENV_FILE" ]; then
  echo "缺少生产环境变量文件：$PRODUCTION_ENV_FILE" >&2
  exit 1
fi

validate_production_env() {
  env_file=$1
  for key in DB_USER DB_PASSWORD DB_NAME JWT_ACCESS_SECRET JWT_ADMIN_ACCESS_SECRET CORS_ORIGINS; do
    value=$(awk -F= -v key="$key" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "$env_file")
    [ -n "$value" ] || {
      echo "生产环境变量缺少必填项：$key" >&2
      exit 1
    }
  done

  attachment_enabled=$(awk -F= '$1 == "ATTACHMENT_ENABLED" { sub(/^[^=]*=/, ""); print; exit }' "$env_file")
  attachment_enabled=${attachment_enabled:-false}
  provider=$(awk -F= '$1 == "OBJECT_STORAGE_PROVIDER" { sub(/^[^=]*=/, ""); print; exit }' "$env_file")
  provider=${provider:-aliyun-oss}
  case "$attachment_enabled" in
    false) ;;
    true)
      [ "$provider" = "aliyun-oss" ] || {
        echo "附件已开启时 OBJECT_STORAGE_PROVIDER 必须为 aliyun-oss" >&2
        exit 1
      }
      ;;
    *)
      echo "ATTACHMENT_ENABLED 必须是 true 或 false" >&2
      exit 1
      ;;
  esac

  case "$provider" in
    aliyun-oss)
      for key in OSS_REGION OSS_ENDPOINT OSS_BUCKET OSS_ACCESS_KEY_ID OSS_ACCESS_KEY_SECRET; do
        value=$(awk -F= -v key="$key" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "$env_file")
        [ -n "$value" ] || {
          echo "对象存储 Provider 为 aliyun-oss 时生产环境变量缺少必填项：$key" >&2
          exit 1
        }
      done
      ;;
    disabled)
      [ "$attachment_enabled" = "false" ] || {
        echo "对象存储 Provider 为 disabled 时 ATTACHMENT_ENABLED 必须为 false" >&2
        exit 1
      }
      ;;
    *)
      echo "生产部署仅支持 OBJECT_STORAGE_PROVIDER=aliyun-oss 或 disabled" >&2
      exit 1
      ;;
  esac
}

validate_production_env "$PRODUCTION_ENV_FILE"

if [ ! -f "$RELEASE_ENV_FILE" ] && { [ "$BACKEND_CHANGED" != "true" ] || [ "$FRONTEND_CHANGED" != "true" ]; }; then
  echo "首次部署必须同时提供前后端镜像" >&2
  exit 1
fi

if [ "$BACKEND_CHANGED" = "true" ] || [ "$FRONTEND_CHANGED" = "true" ]; then
  : "${GHCR_OWNER:?缺少 GHCR_OWNER}"
  : "${GHCR_USERNAME:?缺少 GHCR_USERNAME}"
  : "${GHCR_READ_TOKEN:?缺少 GHCR_READ_TOKEN}"
  IMAGE_NAMESPACE="ghcr.io/$(printf '%s' "$GHCR_OWNER" | tr '[:upper:]' '[:lower:]')"
fi

read_release_value() {
  key=$1
  awk -F= -v key="$key" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "$RELEASE_ENV_FILE"
}

if [ "$BACKEND_CHANGED" = "true" ]; then
  BACKEND_IMAGE="${IMAGE_NAMESPACE}/xiaobao-jizhang-backend:${RELEASE_TAG}"
else
  BACKEND_IMAGE=$(read_release_value 'BACKEND_IMAGE')
  [ -n "$BACKEND_IMAGE" ] || { echo "release.env 缺少 BACKEND_IMAGE" >&2; exit 1; }
fi

if [ "$FRONTEND_CHANGED" = "true" ]; then
  FRONTEND_IMAGE="${IMAGE_NAMESPACE}/xiaobao-jizhang-frontend:${RELEASE_TAG}"
else
  FRONTEND_IMAGE=$(read_release_value 'FRONTEND_IMAGE')
  [ -n "$FRONTEND_IMAGE" ] || { echo "release.env 缺少 FRONTEND_IMAGE" >&2; exit 1; }
fi

# 镜像拉取失败时保留现有发布版本。
RELEASE_ENV_CANDIDATE=$(mktemp "${RELEASE_ENV_FILE}.XXXXXX")
DOCKER_AUTH_DIRECTORY=
cleanup() {
  if [ -n "$DOCKER_AUTH_DIRECTORY" ]; then
    rm -f "$DOCKER_AUTH_DIRECTORY/config.json"
    rmdir "$DOCKER_AUTH_DIRECTORY"
  fi
  rm -f "$RELEASE_ENV_CANDIDATE"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

cat > "$RELEASE_ENV_CANDIDATE" <<EOF
BACKEND_IMAGE=$BACKEND_IMAGE
FRONTEND_IMAGE=$FRONTEND_IMAGE
EOF

compose() {
  docker compose \
    --env-file "$PRODUCTION_ENV_FILE" \
    --env-file "$RELEASE_ENV_CANDIDATE" \
    -f "$COMPOSE_FILE" "$@"
}

if [ "$BACKEND_CHANGED" = "true" ] || [ "$FRONTEND_CHANGED" = "true" ]; then
  DOCKER_AUTH_DIRECTORY=$(mktemp -d)
  # 显式使用临时配置中的认证条目，避免 Docker 选用服务器的默认凭据存储。
  printf '%s\n' '{"auths":{"ghcr.io":{}}}' > "$DOCKER_AUTH_DIRECTORY/config.json"
  (
    export DOCKER_CONFIG="$DOCKER_AUTH_DIRECTORY"
    printf '%s\n' "$GHCR_READ_TOKEN" | docker login ghcr.io --username "$GHCR_USERNAME" --password-stdin
    if [ "$BACKEND_CHANGED" = "true" ]; then
      docker pull "$BACKEND_IMAGE"
    fi
    if [ "$FRONTEND_CHANGED" = "true" ]; then
      docker pull "$FRONTEND_IMAGE"
    fi
  )
fi

compose config >/dev/null

if [ "$PRODUCTION_ENV_FILE" = "$PRODUCTION_ENV_CANDIDATE_FILE" ]; then
  mv -f "$PRODUCTION_ENV_CANDIDATE_FILE" "$ROOT_DIRECTORY/production.env"
  chmod 600 "$ROOT_DIRECTORY/production.env"
  PRODUCTION_ENV_FILE="$ROOT_DIRECTORY/production.env"
fi

compose up -d --wait --wait-timeout 120 postgres redis

# 备份必须先于迁移：先改表结构再备份，备份就失去了回滚价值。
# BACKEND_CHANGED 只在后端镜像变化时为真，此时才存在 schema 变更的可能。
if [ "$BACKEND_CHANGED" = "true" ]; then
  BACKUP_SCRIPT="$ROOT_DIRECTORY/backup-prod.sh"
  if [ ! -f "$BACKUP_SCRIPT" ]; then
    BACKUP_SCRIPT="$ROOT_DIRECTORY/scripts/backup-prod.sh"
  fi
  PRODUCTION_ENV_FILE="$PRODUCTION_ENV_FILE" RELEASE_ENV_FILE="$RELEASE_ENV_CANDIDATE" \
    COMPOSE_FILE="$COMPOSE_FILE" sh "$BACKUP_SCRIPT"
fi

# 每次部署都核对待执行迁移。Prisma 会跳过已应用的迁移。
compose run --rm --no-deps backend ./node_modules/.bin/prisma migrate deploy

if [ "$DEPLOYMENT_CHANGED" = "true" ] || [ "$CONFIG_CHANGED" = "true" ]; then
  compose up -d --no-build --pull never backend frontend
else
  if [ "$BACKEND_CHANGED" = "true" ]; then
    compose up -d --no-build --pull never backend
  fi
  if [ "$FRONTEND_CHANGED" = "true" ]; then
    compose up -d --no-build --pull never frontend
  fi
fi

wait_for_health() {
  url=$1
  attempt=1
  while [ "$attempt" -le 30 ]; do
    if curl --fail --silent --show-error "$url" >/dev/null; then
      return 0
    fi
    sleep 2
    attempt=$((attempt + 1))
  done
  echo "健康检查失败：$url" >&2
  return 1
}

wait_for_health "http://127.0.0.1:${BACKEND_PORT:-8091}/api/health"
wait_for_health "http://127.0.0.1:${FRONTEND_PORT:-8090}/"
mv -f "$RELEASE_ENV_CANDIDATE" "$RELEASE_ENV_FILE"
docker image prune -f
echo "发布完成：$RELEASE_TAG"
