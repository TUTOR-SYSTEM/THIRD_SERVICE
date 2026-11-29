import { getRequestContext } from '@packages/context/request-context';
import { sanitizeLogMessage } from './sanitize-log.helper';

const MAX_DEPTH = 3;

/**
 * One-line, secret-safe description of any thrown value. Unlike `error.message` it also covers
 * errors whose message is empty (e.g. `AggregateError` from a refused connection on both IPv4/IPv6),
 * and includes name, code, syscall, address:port, nested `errors[]` and `cause`.
 */
export function describeError(error: unknown, depth = 0): string {
  if (error === null || error === undefined) return String(error);
  if (typeof error !== 'object') return String(error);

  const e = error as Record<string, unknown>;
  const parts: string[] = [];
  const name = typeof e.name === 'string' ? e.name : 'Error';
  const message = typeof e.message === 'string' ? sanitizeLogMessage(e.message) : '';
  parts.push(message ? `${name}: ${message}` : name);

  for (const key of ['code', 'errno', 'syscall', 'severity', 'routine'] as const) {
    if (e[key] !== undefined && e[key] !== '') parts.push(`${key}=${String(e[key])}`);
  }
  if (e.address !== undefined) {
    parts.push(`target=${String(e.address)}${e.port !== undefined ? `:${String(e.port)}` : ''}`);
  }
  if (typeof e.detail === 'string') parts.push(`detail=${e.detail}`);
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
