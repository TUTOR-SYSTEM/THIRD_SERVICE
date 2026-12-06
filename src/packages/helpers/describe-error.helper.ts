import { getRequestContext } from '@packages/context/request-context';
import { sanitizeLogMessage } from './sanitize-log.helper';

const MAX_DEPTH = 3;

function primitive(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value === 'symbol') return value.toString();
  return undefined;
}

/**
 * One-line, secret-safe description of any thrown value. Unlike `error.message` it also covers
 * errors whose message is empty (e.g. `AggregateError` from a refused connection on both IPv4/IPv6),
 * and includes name, code, syscall, address:port, nested `errors[]` and `cause`. Postgres `detail`
 * is intentionally omitted because it can contain row values (F-37).
 */
export function describeError(error: unknown, depth = 0): string {
  if (error === null) return 'null';
  if (error === undefined) return 'undefined';
  if (typeof error !== 'object') return primitive(error) ?? typeof error;

  const e = error as Record<string, unknown>;
  const parts: string[] = [];
  const name = typeof e.name === 'string' ? e.name : 'Error';
  const message = typeof e.message === 'string' ? sanitizeLogMessage(e.message) : '';
  parts.push(message ? `${name}: ${message}` : name);

  for (const key of ['code', 'errno', 'syscall', 'severity', 'routine'] as const) {
    const value = primitive(e[key]);
    if (value !== undefined && value !== '') parts.push(`${key}=${value}`);
  }
  const address = primitive(e.address);
  if (address !== undefined) {
    const port = primitive(e.port);
    parts.push(`target=${address}${port !== undefined ? `:${port}` : ''}`);
  }
  // Deliberately no `detail`: Postgres puts row values there (e.g. the duplicated email), so it is
  // PII/secret material. `constraint` and `code` are enough to identify the violation (F-37).
  if (typeof e.constraint_name === 'string') parts.push(`constraint=${e.constraint_name}`);

  if (depth < MAX_DEPTH) {
    if (Array.isArray(e.errors) && e.errors.length > 0) {
      parts.push(`errors=[${e.errors.map((x) => describeError(x, depth + 1)).join(' | ')}]`);
    }
    if (e.cause !== undefined) parts.push(`cause=(${describeError(e.cause, depth + 1)})`);
  }
  return parts.join(' ');
}

/** `correlationId=… traceId=… parentTraceId=… service=…` of the current flow, or '' outside one. */
export function traceTag(): string {
  const ctx = getRequestContext();
  if (!ctx) return '';
  return [
    `correlationId=${ctx.correlationId}`,
    `traceId=${ctx.traceId}`,
    ctx.parentTraceId ? `parentTraceId=${ctx.parentTraceId}` : undefined,
    `service=${ctx.serviceName}`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Full log line: `<label> [trace tag] - <described error>`. */
export function formatErrorLog(label: string, error: unknown): string {
  const tag = traceTag();
  return `${label}${tag ? ` ${tag}` : ''} - ${describeError(error)}`;
}
