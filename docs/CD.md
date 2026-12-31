# Deploy lên VPS khi có commit trên `develop` (third)

- `ci.yaml`: push lên nhánh khác `develop`, hoặc PR vào `develop`, thì chạy typecheck, lint, test, build.
- `cd.yaml` (`Deploy`): push lên `develop` thì chạy lại `ci.yaml` trên đúng commit đó; chỉ khi CI xanh mới build image, push `<dockerhub-username>/tutor-third:<version>`, gắn git tag `vX.Y.Z`, rồi SSH vào VPS chạy `scripts/deploy.sh`. Tag `latest` chỉ gắn sau khi deploy qua health check.
- Các action ghim theo SHA commit (tag ghi ở comment). Cập nhật action thì đổi cả SHA lẫn comment.

## Chuẩn bị (làm một lần)

### VPS

1. Có Docker Engine, Compose plugin và user deploy thuộc nhóm `docker`.
2. Hạ tầng postgres/redis/rabbitmq (repo gateway) đang chạy, mạng `tutor-app` đã tồn tại.
3. Tạo `~/tutor/third/docker.env` chứa biến môi trường của service. Workflow chỉ chép `docker-compose.yml` và `scripts/deploy.sh`.
4. Repo Docker Hub riêng tư: chạy `docker login` bằng user deploy với token chỉ đọc.

### GitHub (Settings → Secrets and variables → Actions)

| Loại | Tên | Giá trị |
|---|---|---|
| Variable | `DOCKERHUB_USERNAME` | Tên tài khoản Docker Hub |
| Secret | `DOCKERHUB_TOKEN` | Access token, quyền Read & Write |
| Variable | `VPS_HOST`, `VPS_USER` | Địa chỉ và user deploy |
| Variable | `VPS_PORT` | Cổng SSH, không khai thì dùng 22 |
| Secret | `DEPLOY_KEY_B64` | Private key SSH của user deploy, mã hoá base64 |
| Secret | `VPS_KNOWN_HOSTS` | Kết quả `ssh-keyscan -p <cổng> <host>` |

### Bảo vệ nhánh `develop` (Settings → Branches)

Bật "Require a pull request before merging" và "Require status checks to pass" (chọn các job của `CI`), để PR có CI đỏ không merge được. `Deploy` vẫn tự chạy lại CI trước khi build, nên kể cả push thẳng thì bản đỏ cũng không lên VPS.

## Migration database

`Deploy` **không** chạy migration. Nếu bản mới đổi schema, chạy `bun run db:migrate` (chạy qua repo tutor-service) với database production trước khi merge vào `develop`.

## Version

`scripts/next-version.sh`: chưa có tag thì `1.0.0`, sau đó tăng dần (`1.0.9` → `1.1.0`). Chạy lại `Deploy` cho commit đã có tag thì giữ nguyên version.

## Rollback

`scripts/deploy.sh` coi bản mới là khoẻ khi `GET /health/ready` trả 200 (Redis, Postgres và listener RabbitMQ đều sẵn sàng), chờ tối đa 60 giây. Script gắn tag cục bộ `tutor-third:rollback` cho image đang chạy trước khi kéo bản mới. Bản mới không qua health check thì script tự chạy lại image đó và vẫn báo lỗi (job `deploy` đỏ, `latest` không bị đổi).

Quay lại một version cụ thể bằng tay:

```bash
cd ~/tutor/third
SERVICE_IMAGE=<dockerhub-username>/tutor-third:<version-cũ> bash scripts/deploy.sh
```

## Xem phiên bản đang chạy

```bash
docker compose --env-file docker.env exec -T third printenv APP_VERSION GIT_COMMIT
```
