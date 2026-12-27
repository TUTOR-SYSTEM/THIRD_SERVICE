/**
 * Process-wide flag for the RabbitMQ listener (L13). main.ts sets it once `startAllMicroservices()`
 * has bound the queue; `GET /health/ready` reports not-ready until then. HTTP itself stays up while
 * the broker is down (F-33), so `GET /` alone cannot tell a deploy that RPC is broken.
 */
let rpcListenerReady = false;

export function markRpcListenerReady(ready = true): void {
  rpcListenerReady = ready;
}

export function isRpcListenerReady(): boolean {
  return rpcListenerReady;
}
