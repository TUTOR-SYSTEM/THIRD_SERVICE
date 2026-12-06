import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { Observable, type Subscription } from 'rxjs';
import { randomUUID } from 'node:crypto';
import { describeError } from '../helpers/describe-error.helper';
import {
  CORRELATION_ID_HEADER,
  PARENT_TRACE_ID_HEADER,
  runWithRequestContext,
  SERVICE_NAME_HEADER,
} from '@packages/context/request-context';

const SERVICE_NAME = 'third-service';

/** Only IDs/tags reach logs: no newlines/ANSI, bounded length (report F-36). */
export const TRACE_HEADER_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function sanitizeTraceHeader(value: unknown): string | undefined {
  const raw = Buffer.isBuffer(value) ? value.toString('utf8') : value;
  return typeof raw === 'string' && TRACE_HEADER_PATTERN.test(raw) ? raw : undefined;
}

function readHeader(headers: Record<string, unknown> | undefined, key: string): string | undefined {
  return sanitizeTraceHeader(headers?.[key]);
}

/** Extracts `{pattern, headers}` from the RMQ context — AMQP headers live on `properties.headers`. */
function readRpcMetadata(context: ExecutionContext): {
  pattern: string;
  headers: Record<string, unknown> | undefined;
} {
  const rmqContext = context.switchToRpc().getContext<RmqContext>();
  const message = rmqContext.getMessage() as
    { properties?: { headers?: Record<string, unknown> } } | undefined;
  return { pattern: rmqContext.getPattern(), headers: message?.properties?.headers };
}

/**
 * Registered as a *microservice-scoped* global interceptor in `main.ts`
 * (`rmqMicroservice.useGlobalInterceptors(...)`)
 * — every `@MessagePattern`/`@EventPattern` handler runs inside the
 * `RequestContext` this opens. Reads the caller's `correlationId` (kept unchanged for the whole
 * distributed flow) and `traceId` (becomes this hop's `parentTraceId`) off the message headers
 * `RmqProducer.send()`/`.emit()` attach on the sending side (see `[[rmq-rpc-plumbing]]`
 * memory), mints a fresh `traceId` for this hop. Entry/exit are logged through the Nest Logger only.
 */
@Injectable()
export class TraceContextInterceptor implements NestInterceptor {
  private readonly logger = new Logger(TraceContextInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'rpc') {
      return next.handle();
    }

    const { pattern, headers } = readRpcMetadata(context);

    const correlationId = readHeader(headers, CORRELATION_ID_HEADER) ?? randomUUID();
    const parentTraceId = readHeader(headers, PARENT_TRACE_ID_HEADER);
    const callerService = readHeader(headers, SERVICE_NAME_HEADER);
    const traceId = randomUUID();

    const startTime = Date.now();
    const trace = `correlationId=${correlationId} traceId=${traceId}${
      parentTraceId ? ` parentTraceId=${parentTraceId}` : ''
    } from=${callerService ?? 'unknown'}`;
    this.logger.log(`[RPC] ${pattern} <- ${trace}`);

    return new Observable((subscriber) => {
      let inner: Subscription | undefined;
      runWithRequestContext(
        { correlationId, traceId, parentTraceId, serviceName: SERVICE_NAME },
        () => {
          inner = next.handle().subscribe({
            next: (value) => {
              subscriber.next(value);
            },
            error: (err: unknown) => {
              this.logger.error(`[RPC ERROR] ${pattern} ${trace} - ${describeError(err)}`);
              subscriber.error(err);
            },
            complete: () => {
              this.logger.log(`[RPC] ${pattern} -> ${trace} - ${Date.now() - startTime}ms`);
              subscriber.complete();
            },
          });
        },
      );
      return () => inner?.unsubscribe();
    });
  }
}
