/**
 * Minimal local typings for `amqplib` (the package ships no types; `@types/amqplib` is not a
 * dependency). They cover only what the dead-letter helper uses, so the file is type-checked and
 * satisfies `@typescript-eslint/no-unsafe-*` instead of resolving `amqplib` as `any`.
 *
 * If `@types/amqplib` is added later, remove this file so the official types take over.
 */
declare module 'amqplib' {
  export namespace Options {
    interface Connect {
      protocol?: string;
      hostname?: string;
      port?: number;
      username?: string;
      password?: string;
      vhost?: string;
      heartbeat?: number;
    }
  }

  export interface Channel {
    on(event: string, listener: (...args: unknown[]) => void): void;
    assertExchange(
      exchange: string,
      type: string,
      options?: { durable?: boolean },
    ): Promise<unknown>;
    assertQueue(
      queue: string,
      options?: { durable?: boolean; arguments?: Record<string, unknown> },
    ): Promise<unknown>;
    bindQueue(queue: string, source: string, pattern: string): Promise<unknown>;
    close(): Promise<void>;
  }

  export interface Connection {
    on(event: string, listener: (...args: unknown[]) => void): void;
    createChannel(): Promise<Channel>;
    close(): Promise<void>;
  }

  export function connect(url: string | Options.Connect): Promise<Connection>;
}
