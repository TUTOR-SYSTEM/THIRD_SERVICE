#!/usr/bin/env bash
# Kéo image từ Docker Hub và chạy lại service `third` trên VPS.
#
# Dùng (trên VPS):  SERVICE_IMAGE=<user>/<image>:<version> bash scripts/deploy.sh
# Cần sẵn: file docker.env trong thư mục này, hạ tầng (postgres/redis/rabbitmq) đang chạy trên mạng tutor-app.
# Repo Docker Hub riêng tư thì cần `docker login` trước.
# KHÔNG chạy migration database: xem docs/CD.md.

set -Eeuo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

SERVICE="third"
PORT="4003"
STEP="khởi động"

# CI_LOG=1 (do cd.yaml đặt): in theo dạng GitHub Actions để lỗi hiện ở Annotations
report() {
  if [[ -n "${CI_LOG:-}" ]]; then
    echo "::error title=Lỗi deploy trên VPS::$*"
  else
    echo "[LỖI] $*" >&2
  fi
}

die() {
  report "Bước '$STEP': $*"
  exit 1
}

log() {
  STEP="$1"
  echo "[$(date '+%H:%M:%S')] $STEP"
}

trap 'rc=$?; report "Bước \"$STEP\" thất bại (exit $rc): $BASH_COMMAND"' ERR

compose() {
  docker compose --env-file docker.env "$@"
}

log "Kiểm tra môi trường"
[[ -n "${SERVICE_IMAGE:-}" ]] || die "Chưa đặt SERVICE_IMAGE (vd user/image:1.0.0)."
export SERVICE_IMAGE
command -v docker >/dev/null || die "Chưa cài docker."
docker compose version >/dev/null 2>&1 || die "Chưa cài docker compose plugin."
docker info >/dev/null 2>&1 || die "Không gọi được Docker (daemon tắt hoặc user chưa thuộc nhóm docker)."
log "Lấy docker.env từ ~/tutor trên VPS"
# Nguồn mặc định là ~/tutor/docker.env; đặt DOCKER_ENV_SRC để lấy file khác.
ENV_SRC="${DOCKER_ENV_SRC:-$HOME/tutor/docker.env}"
if [[ -f "$ENV_SRC" ]]; then
  if [[ "$(realpath -m "$ENV_SRC")" != "$(realpath -m docker.env)" ]]; then
    install -m 600 "$ENV_SRC" docker.env
  fi
  echo "Đã lấy $ENV_SRC"
else
  echo "Không có $ENV_SRC, dùng docker.env đang có trong $PWD."
fi

[[ -f docker.env ]] || die "Thiếu $PWD/docker.env, tạo file này trên VPS trước."
docker network inspect tutor-app >/dev/null 2>&1 || die "Chưa có mạng tutor-app, chạy hạ tầng trước."

log "Ghi lại image đang chạy để quay lại nếu bản mới lỗi"
# Gắn tag cục bộ theo image ID: pull bản mới không ghi đè được tag này.
ROLLBACK_IMAGE="tutor-third:rollback"
has_rollback=0
old_cid=$(compose ps -q "$SERVICE" 2>/dev/null || true)
if [[ -n "$old_cid" ]] && old_image_id=$(docker inspect --format '{{.Image}}' "$old_cid" 2>/dev/null); then
  docker tag "$old_image_id" "$ROLLBACK_IMAGE"
  has_rollback=1
else
  echo "Chưa có container $SERVICE đang chạy: lỗi thì không có bản cũ để quay lại."
fi

log "Kéo image $SERVICE_IMAGE (lỗi quyền thì chạy docker login)"
compose pull "$SERVICE"

log "Chạy container mới"
compose up -d --no-build "$SERVICE"

# Khoẻ = GET /health/ready trả 200 (Redis, Postgres và listener RabbitMQ đều sẵn sàng).
# Image cũ chưa có route này (404) thì quay về cách cũ: GET / trả dưới 500.
wait_healthy() {
  local base="http://127.0.0.1:$PORT"
  local check="fetch('$base/health/ready').then(r => r.status === 404 ? fetch('$base/').then(o => o.status < 500) : r.status === 200).then(ok => process.exit(ok ? 0 : 1), () => process.exit(1))"
  for _ in $(seq 1 30); do
    if compose exec -T "$SERVICE" node -e "$check" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

log "Health check cổng $PORT trong container"
if ! wait_healthy; then
  compose logs --tail 50 "$SERVICE" || true
  if [[ "$has_rollback" != 1 ]]; then
    die "Service không trả lời, xem log container ở trên."
  fi
  log "Quay lại image trước đó"
  SERVICE_IMAGE="$ROLLBACK_IMAGE" compose up -d --no-build "$SERVICE"
  if wait_healthy; then
    die "Bản $SERVICE_IMAGE không trả lời (log ở trên); đã quay lại image trước đó và nó đang chạy."
  fi
  compose logs --tail 50 "$SERVICE" || true
  die "Bản $SERVICE_IMAGE không trả lời, và image trước đó cũng không lên lại được. Cần xử lý tay."
fi

log "Phiên bản đang chạy"
# Image cũ (rollback) không có APP_VERSION: không coi là lỗi
compose exec -T "$SERVICE" printenv APP_VERSION GIT_COMMIT || true

echo "[OK] Deploy xong."
