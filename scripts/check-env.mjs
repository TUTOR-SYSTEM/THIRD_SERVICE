#!/usr/bin/env node
/**
 * Kiểm tra biến môi trường trước khi chạy `docker compose ... up` (third-service).
 *
 * Chạy trước compose để một biến bị thiếu/yếu báo lỗi dễ đọc, thay vì lỗi nội suy
 * `${VAR:?set VAR}` khó hiểu hoặc container boot lên rồi crash.
 *
 * Cách dùng:
 *   node scripts/check-env.mjs                      # kiểm tra ./docker.env (file env của compose)
 *   node scripts/check-env.mjs .env                 # kiểm tra file khác
 *   node scripts/check-env.mjs docker.env   (dùng tham số vị trí: Node tự bắt cờ --env-file)
 *
 * Nội dung kiểm tra (bám sát các điểm thực sự gây lỗi trong repo):
 *   - Nội suy của docker-compose.yml: REDIS_PASSWORD, POSTGRES_DB/USER/PASSWORD, RABBITMQ_USER/PASSWORD
 *   - main.ts: khoá RPC theo cặp RPC_KEY_* (>= 32 ký tự; production: mỗi cặp một khoá riêng) và
 *     các thành phần RabbitMQ
 *   - Constructor EmailService: SMTP_HOST, MAIL_FROM, SMTP_USER/SMTP_PASS phải đi theo cặp
 *   - getJwtTokensConfig(): JWT_ACCESS_SECRET (hoặc JWT_SECRET)
 *   - Chỉ trong production: PASSWORD_RESET_URL_BASE phải là URL https công khai
 *   - Chỉ cảnh báo: Cloudflare R2 (upload bị tắt), giá trị placeholder trong production
 *
 * Không bao giờ in giá trị secret — chỉ in tên biến. Biến môi trường của shell được ưu tiên
 * hơn file, đúng thứ tự nội suy của `docker compose --env-file` (shell > --env-file > .env).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';

const MIN_SECRET_LENGTH = 32;
const DEFAULT_ENV_FILE = 'docker.env';
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);
const PLACEHOLDER_PATTERN = /change[_-]?me|<[^>]+>|example\.com|your[-_]?/i;

const REQUIRED = [
  ['REDIS_PASSWORD', 'docker-compose.yml dựng REDIS_URL từ biến này và Redis yêu cầu mật khẩu'],
  ['POSTGRES_DB', 'docker-compose.yml dựng DATABASE_URL từ biến này'],
  ['POSTGRES_USER', 'docker-compose.yml dựng DATABASE_URL từ biến này'],
  ['POSTGRES_PASSWORD', 'docker-compose.yml dựng DATABASE_URL từ biến này'],
  ['RABBITMQ_USER', 'compose nội suy biến này; broker đăng nhập bằng credential này'],
  ['RABBITMQ_PASSWORD', 'compose nội suy biến này; mật khẩu phải đi kèm RABBITMQ_USER'],
  [
    'RABBITMQ_THIRD_PASSWORD',
    'docker-compose.yml dùng biến này làm RABBITMQ_PASSWORD của tài khoản third_svc',
  ],
  ['SMTP_HOST', 'EmailService ném lỗi ngay khi khởi tạo nếu thiếu biến này'],
  ['MAIL_FROM', 'EmailService ném lỗi ngay khi khởi tạo nếu thiếu biến này'],
];

const R2_REQUIRED = [
  'CLOUDFLARE_R2_ENDPOINT',
  'CLOUDFLARE_R2_ACCESS_KEY_ID',
  'CLOUDFLARE_R2_SECRET_ACCESS_KEY',
];

function parseArgs(argv) {
  let file = DEFAULT_ENV_FILE;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      return { help: true, file };
    }
    if (arg === '--env-file' || arg === '--file' || arg === '-f') {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} cần một đường dẫn`);
      file = value;
      continue;
    }
    if (arg.startsWith('-')) throw new Error(`Tùy chọn không hợp lệ: ${arg}`);
    file = arg;
  }
  return { help: false, file };
}

/**
 * Parser dotenv tối giản: `KEY=value`, `export` tùy chọn, giá trị có nháy, và comment `#`.
 * Cố ý không dùng dependency để preflight chạy được trước khi cài package.
 */
function parseEnvFile(text) {
  const values = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;

    let value = match[2].trim();
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      const end = value.indexOf(quote, 1);
      value = end === -1 ? value.slice(1) : value.slice(1, end);
    } else {
      const comment = value.indexOf(' #');
      if (comment !== -1) value = value.slice(0, comment);
      value = value.trim();
    }
    values.set(match[1], value);
  }
  return values;
}

function buildReader(fileValues) {
  // Shell ưu tiên hơn file, giống nội suy của `docker compose --env-file`.
  const get = (key) => {
    const fromShell = process.env[key]?.trim();
    if (fromShell) return fromShell;
    return (fileValues.get(key) ?? '').trim();
  };
  const has = (key) => get(key).length > 0;
  return { get, has };
}

function isPositiveInteger(value) {
  return /^[1-9]\d*$/.test(value);
}

function describeUrlProblem(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return 'phải là URL tuyệt đối';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'phải dùng http hoặc https';
  }
  if (url.username || url.password) return 'không được chứa credential';
  if (url.search || url.hash) return 'phải là URL gốc, không có query hoặc fragment';
  return undefined;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      'Cách dùng: node scripts/check-env.mjs [--env-file <path>] [path]\n' +
        `File mặc định: ${DEFAULT_ENV_FILE}\n`,
    );
    return 0;
  }

  const filePath = resolve(process.cwd(), args.file);
  const relPath = relative(process.cwd(), filePath);
  const displayPath = relPath && !relPath.startsWith('..') ? relPath : filePath;

  if (!existsSync(filePath)) {
    process.stderr.write(
      `\n✖ Không tìm thấy file env: ${displayPath}\n` +
        '  Tạo file từ template rồi điền giá trị thật:\n' +
        '    cp .env.example docker.env\n',
    );
    return 1;
  }

  const { get, has } = buildReader(parseEnvFile(readFileSync(filePath, 'utf8')));
  const errors = [];
  const warnings = [];

  const error = (key, message) => errors.push(`${key}: ${message}`);
  const warn = (key, message) => warnings.push(`${key}: ${message}`);

  // ── Biến bắt buộc ────────────────────────────────────────────────────────
  for (const [key, why] of REQUIRED) {
    if (!has(key)) error(key, `đang thiếu (${why})`);
  }

  const jwtAccessSecret = get('JWT_ACCESS_SECRET') || get('JWT_SECRET');
  if (!jwtAccessSecret) {
    error(
      'JWT_ACCESS_SECRET',
      'đang thiếu (hoặc đặt JWT_SECRET); ứng dụng sẽ fail-fast khi khởi động',
    );
  }

  // ── Kiểm tra định dạng/giá trị ───────────────────────────────────────────
  // F-27: third verifies the keys of its three pairs; RPC_ACTOR_SECRET is only the rollout fallback.
  const RPC_KEYS = ['RPC_KEY_GATEWAY_THIRD', 'RPC_KEY_TUTOR_THIRD', 'RPC_KEY_THIRD_USER', 'RPC_ACTOR_SECRET'];
  if (!RPC_KEYS.some((key) => get(key))) {
    error('RPC_KEY_GATEWAY_THIRD', 'cần ít nhất một khoá RPC (main.ts từ chối khởi động nếu thiếu)');
  }
  for (const key of RPC_KEYS) {
    const value = get(key);
    if (value && value.length < MIN_SECRET_LENGTH) {
      error(key, `quá ngắn (${value.length} ký tự, cần >= ${MIN_SECRET_LENGTH})`);
    }
  }
  if (jwtAccessSecret && jwtAccessSecret.length < MIN_SECRET_LENGTH) {
    warn('JWT_ACCESS_SECRET', `ngắn hơn ${MIN_SECRET_LENGTH} ký tự — nên dùng secret dài hơn`);
  }

  for (const key of ['POSTGRES_PORT', 'REDIS_PORT', 'SMTP_PORT']) {
    const value = get(key);
    if (value && !isPositiveInteger(value)) {
      error(key, 'phải là số nguyên dương');
    }
  }

  const smtpUser = has('SMTP_USER');
  const smtpPass = has('SMTP_PASS');
  if (smtpUser !== smtpPass) {
    error('SMTP_USER/SMTP_PASS', 'phải được đặt cùng nhau (hoặc cùng để trống)');
  }

  const smtpSecure = get('SMTP_SECURE');
  if (smtpSecure && smtpSecure !== 'true' && smtpSecure !== 'false') {
    warn('SMTP_SECURE', 'nên là "true" hoặc "false"');
  }

  const nodeEnv = get('NODE_ENV') || 'production'; // compose mặc định production
  if (nodeEnv !== 'development' && nodeEnv !== 'test' && nodeEnv !== 'production') {
    warn('NODE_ENV', 'nên là development, test hoặc production');
  }

  // ── PASSWORD_RESET_URL_BASE (EmailService) ───────────────────────────────
  const resetBase = get('PASSWORD_RESET_URL_BASE');
  if (nodeEnv === 'production') {
    if (!resetBase) {
      error(
        'PASSWORD_RESET_URL_BASE',
        'bắt buộc trong production (URL https công khai, ví dụ https://tutor.example.com)',
      );
    } else {
      const problem = describeUrlProblem(resetBase);
      if (problem) {
        error('PASSWORD_RESET_URL_BASE', problem);
      } else {
        const url = new URL(resetBase);
        if (url.protocol !== 'https:') {
          error('PASSWORD_RESET_URL_BASE', 'phải dùng https trong production');
        }
        if (LOCAL_HOSTNAMES.has(url.hostname.toLowerCase())) {
          error('PASSWORD_RESET_URL_BASE', 'không được trỏ tới localhost trong production');
        }
      }
    }
    // L1: production từ chối khởi động khi một peer còn rơi về RPC_ACTOR_SECRET hoặc hai cặp dùng
    // chung một giá trị (src/packages/helpers/rpc-caller.policy.ts), trừ khi RPC_ALLOW_LEGACY_KEY=true.
    const PAIR_KEYS = ['RPC_KEY_GATEWAY_THIRD', 'RPC_KEY_TUTOR_THIRD', 'RPC_KEY_THIRD_USER'];
    const legacyKey = get('RPC_ACTOR_SECRET');
    const effective = PAIR_KEYS.map((key) => [key, get(key) || legacyKey]).filter(([, v]) => v);
    const shared = effective
      .filter(
        ([key, value]) =>
          (legacyKey && value === legacyKey) ||
          effective.some(([other, otherValue]) => other !== key && otherValue === value),
      )
      .map(([key]) => key);
    if (shared.length > 0) {
      const message =
        'chưa có khoá riêng (đang dùng RPC_ACTOR_SECRET hoặc trùng giá trị với cặp khác); ' +
        'main.ts từ chối khởi động trong production';
      if (get('RPC_ALLOW_LEGACY_KEY') === 'true') {
        warn(shared.join(', '), `${message}, đang được cho qua vì RPC_ALLOW_LEGACY_KEY=true`);
      } else {
        error(shared.join(', '), `${message} (đặt RPC_ALLOW_LEGACY_KEY=true chỉ trong lúc chuyển khoá)`);
      }
    }
    for (const key of PAIR_KEYS) {
      if (!get(key) && !legacyKey) warn(key, 'chưa đặt — service tương ứng không gọi được third');
    }
    // Giá trị mẫu trong .env.example không được lọt vào boot production.
    const placeholderKeys = [
      ...REQUIRED.map(([key]) => key),
      'JWT_ACCESS_SECRET',
      'JWT_SECRET',
      'RPC_KEY_GATEWAY_THIRD',
      'RPC_KEY_TUTOR_THIRD',
      'RPC_KEY_THIRD_USER',
      'PASSWORD_RESET_URL_BASE',
    ];
    for (const key of placeholderKeys) {
      const value = get(key);
      if (value && PLACEHOLDER_PATTERN.test(value)) {
        error(key, 'vẫn là giá trị mẫu (placeholder) khi NODE_ENV=production');
      }
    }
  } else if (resetBase) {
    const problem = describeUrlProblem(resetBase);
    if (problem) error('PASSWORD_RESET_URL_BASE', problem);
  } else {
    warn(
      'PASSWORD_RESET_URL_BASE',
      'chưa đặt — link trong email sẽ rơi về http://localhost:3000 (ổn khi chạy local)',
    );
  }

  // ── Tính năng tùy chọn: chỉ cảnh báo, không chặn boot ───────────────────
  const missingR2 = R2_REQUIRED.filter((key) => !has(key));
  if (missingR2.length === R2_REQUIRED.length) {
    warn('CLOUDFLARE_R2_*', 'chưa cấu hình — upload file sẽ bị tắt');
  } else if (missingR2.length > 0) {
    warn('CLOUDFLARE_R2_*', `chưa đầy đủ (thiếu ${missingR2.join(', ')}) — upload sẽ bị tắt`);
  } else if (!has('CLOUDFLARE_R2_PUBLIC_URL')) {
    warn('CLOUDFLARE_R2_PUBLIC_URL', 'chưa đặt — response upload không tạo được URL công khai');
  }

  if (has('CORS_ORIGIN') && !has('CORS_ORIGINS')) {
    warn('CORS_ORIGIN', 'có vẻ gõ sai tên — ứng dụng đọc CORS_ORIGINS (phân tách bằng dấu phẩy)');
  }
  if (!has('THIRD_QUEUE')) {
    warn('THIRD_QUEUE', 'chưa đặt — RPC listener dùng mặc định third_queue');
  }
  if (!has('TEST_EMAIL_RECIPIENT')) {
    warn('TEST_EMAIL_RECIPIENT', 'chưa đặt — route test email của admin sẽ trả 503');
  }

  // ── Báo cáo ──────────────────────────────────────────────────────────────
  if (errors.length > 0) {
    process.stderr.write(`\n✖ Kiểm tra env thất bại cho ${displayPath}\n`);
    for (const message of errors) process.stderr.write(`  ✖ ${message}\n`);
    if (warnings.length > 0) {
      process.stderr.write('\nCảnh báo:\n');
      for (const message of warnings) process.stderr.write(`  ⚠ ${message}\n`);
    }
    process.stderr.write(
      `\n${errors.length} lỗi. Sửa ${displayPath} trước khi chạy docker compose.\n`,
    );
    return 1;
  }

  process.stdout.write(`\n✔ Kiểm tra env hợp lệ cho ${displayPath}\n`);
  if (warnings.length > 0) {
    for (const message of warnings) process.stdout.write(`  ⚠ ${message}\n`);
  }
  return 0;
}

try {
  process.exitCode = main();
} catch (err) {
  process.stderr.write(`✖ Kiểm tra env bị lỗi: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
}
