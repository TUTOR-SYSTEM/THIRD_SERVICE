/**
 * Builds the AMQP connection URL.
 *
 * `RABBITMQ_URL` wins when set. Otherwise the URL is assembled from discrete variables so a host
 * that only exposes the parts (Railway, compose) still connects:
 *   RABBITMQ_HOST (required), RABBITMQ_PORT (5672), RABBITMQ_USER | RABBITMQ_DEFAULT_USER,
 *   RABBITMQ_PASSWORD | RABBITMQ_DEFAULT_PASS, RABBITMQ_VHOST ("/"), RABBITMQ_TLS ("true" -> amqps).
 * Returns undefined when neither a URL nor a host is configured.
 */
export function resolveRabbitMqUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const pick = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = env[key]?.trim();
      if (value) return value;
    }
    return undefined;
  };

  const url = pick('RABBITMQ_URL');
  if (url) return url;

  const host = pick('RABBITMQ_HOST', 'RABBITMQ_HOSTNAME');
  if (!host) return undefined;

  const protocol = pick('RABBITMQ_TLS')?.toLowerCase() === 'true' ? 'amqps' : 'amqp';
  const port = pick('RABBITMQ_PORT') ?? (protocol === 'amqps' ? '5671' : '5672');
  const user = pick('RABBITMQ_USER', 'RABBITMQ_USERNAME', 'RABBITMQ_DEFAULT_USER');
  const password = pick('RABBITMQ_PASSWORD', 'RABBITMQ_PASS', 'RABBITMQ_DEFAULT_PASS');
  const vhost = pick('RABBITMQ_VHOST');

  const auth = user
    ? `${encodeURIComponent(user)}${password ? ':' + encodeURIComponent(password) : ''}@`
    : '';
  const path = vhost && vhost !== '/' ? `/${encodeURIComponent(vhost.replace(/^\//, ''))}` : '';
  return `${protocol}://${auth}${host}:${port}${path}`;
}

export interface RabbitMqConnection {
  protocol: 'amqp' | 'amqps';
  hostname: string;
  port: number;
  username?: string;
  password?: string;
  vhost: string;
}

/**
 * Connection settings from the discrete .env values (no URL): RABBITMQ_HOST (default localhost),
 * RABBITMQ_PORT, RABBITMQ_USER | RABBITMQ_DEFAULT_USER, RABBITMQ_PASSWORD | RABBITMQ_DEFAULT_PASS,
 * RABBITMQ_VHOST, RABBITMQ_TLS. Used when any of host/user/password/port is set; otherwise falls
 * back to the `RABBITMQ_URL` string. Returns undefined when nothing is configured.
 * Both shapes are accepted by amqplib `connect()` and Nest's RMQ `urls`.
 */
export function resolveRabbitMqConnection(
  env: NodeJS.ProcessEnv = process.env,
): RabbitMqConnection | string | undefined {
  const pick = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = env[key]?.trim();
      if (value) return value;
    }
    return undefined;
  };
  const host = pick('RABBITMQ_HOST', 'RABBITMQ_HOSTNAME');
  const username = pick('RABBITMQ_USER', 'RABBITMQ_USERNAME', 'RABBITMQ_DEFAULT_USER');
  const password = pick('RABBITMQ_PASSWORD', 'RABBITMQ_PASS', 'RABBITMQ_DEFAULT_PASS');
  const port = pick('RABBITMQ_PORT');
  if (!host && !username && !password && !port) return resolveRabbitMqUrl(env);

  const tls = pick('RABBITMQ_TLS')?.toLowerCase() === 'true';
  return {
    protocol: tls ? 'amqps' : 'amqp',
    hostname: host ?? 'localhost',
    port: Number(port ?? (tls ? 5671 : 5672)),
    username,
    password,
    vhost: pick('RABBITMQ_VHOST') ?? '/',
  };
}
