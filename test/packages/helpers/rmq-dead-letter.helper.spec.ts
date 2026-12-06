import { Logger } from '@nestjs/common';
import { connect } from 'amqplib';
import {
  assertDeadLetterTopology,
  assertDeadLetterTopologySafe,
  deadLetterNames,
  deadLetterPolicyCommand,
  deadLetterQueueArguments,
  deadLetterRetentionPolicyCommand,
  DLQ_MAX_LENGTH,
  DLQ_MESSAGE_TTL_MS,
} from '@packages/helpers/rmq-dead-letter.helper';

jest.mock('amqplib', () => ({ connect: jest.fn() }));

describe('rmq dead-letter helper (report F-14, F-24)', () => {
  const channel = {
    assertExchange: jest.fn().mockResolvedValue({}),
    assertQueue: jest.fn().mockResolvedValue({}),
    bindQueue: jest.fn().mockResolvedValue({}),
    close: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  };
  const connection = {
    createChannel: jest.fn().mockResolvedValue(channel),
    on: jest.fn(),
    close: jest.fn().mockResolvedValue(undefined),
  };
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    (connect as unknown as jest.Mock).mockResolvedValue(connection);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => warn.mockRestore());

  it('derives the DLX, DLQ and routing key from the work queue name', () => {
    expect(deadLetterNames('third_queue')).toEqual({
      exchange: 'third_queue.dlx',
      queue: 'third_queue.dlq',
      routingKey: 'third_queue.dlq',
    });
  });

  it('declares a durable direct exchange, a durable DLQ with retention limits and binds them', async () => {
    const names = await assertDeadLetterTopology('amqp://x', 'third_queue');
    expect(connect).toHaveBeenCalledWith('amqp://x');
    expect(channel.assertExchange).toHaveBeenCalledWith('third_queue.dlx', 'direct', {
      durable: true,
    });
    expect(channel.assertQueue).toHaveBeenCalledWith('third_queue.dlq', {
      durable: true,
      arguments: { 'x-message-ttl': DLQ_MESSAGE_TTL_MS, 'x-max-length': DLQ_MAX_LENGTH },
    });
    expect(channel.bindQueue).toHaveBeenCalledWith(
      'third_queue.dlq',
      'third_queue.dlx',
      'third_queue.dlq',
    );
    expect(names.queue).toBe('third_queue.dlq');
    expect(connection.close).toHaveBeenCalled();
  });

  it('never declares or alters the work queue itself', async () => {
    await assertDeadLetterTopology('amqp://x', 'third_queue');
    const declared = channel.assertQueue.mock.calls.map((c) => c[0]);
    expect(declared).not.toContain('third_queue');
  });

  it('closes the connection even when a declaration fails', async () => {
    channel.assertExchange.mockRejectedValueOnce(new Error('denied'));
    await expect(assertDeadLetterTopology('amqp://x', 'third_queue')).rejects.toThrow('denied');
    expect(connection.close).toHaveBeenCalled();
  });

  it('keeps booting when the DLQ already exists with other arguments (F-24)', async () => {
    const precondition = Object.assign(
      new Error('Channel closed by server: 406 (PRECONDITION_FAILED)'),
      { code: 406 },
    );
    channel.assertQueue.mockRejectedValueOnce(precondition);

    await expect(assertDeadLetterTopology('amqp://x', 'third_queue')).resolves.toEqual({
      exchange: 'third_queue.dlx',
      queue: 'third_queue.dlq',
      routingKey: 'third_queue.dlq',
    });
    // A fresh channel is opened to bind after the failed assertion closed the first one.
    expect(connection.createChannel).toHaveBeenCalledTimes(2);
    expect(channel.bindQueue).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('third-dlq-retention'));
  });

  it('exposes the retention arguments and one-time policy command (F-24)', () => {
    expect(deadLetterQueueArguments()).toEqual({
      'x-message-ttl': 3_600_000,
      'x-max-length': 5_000,
    });
    expect(deadLetterRetentionPolicyCommand('third_queue')).toBe(
      'rabbitmqctl set_policy third-dlq-retention "^third_queue\\.dlq$" \'{"message-ttl":3600000,"max-length":5000}\' --apply-to queues',
    );
  });

  it('does not throw at boot when the broker is unavailable (report F-33)', async () => {
    (connect as unknown as jest.Mock).mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(assertDeadLetterTopologySafe('amqp://x', 'third_queue', 50)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('starting without declaring'));
  });

  it('times out a hanging broker connection instead of blocking boot (report F-33)', async () => {
    (connect as unknown as jest.Mock).mockReturnValueOnce(new Promise(() => undefined));
    await expect(assertDeadLetterTopologySafe('amqp://x', 'third_queue', 10)).resolves.toBeNull();
  });

  it('builds the broker policy command for the work queue', () => {
    expect(deadLetterPolicyCommand('third_queue')).toBe(
      'rabbitmqctl set_policy third-dlx "^third_queue$" \'{"dead-letter-exchange":"third_queue.dlx","dead-letter-routing-key":"third_queue.dlq"}\' --apply-to queues',
    );
  });
});
