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

describe('Helper dead-letter của rmq (báo cáo F-14, F-24)', () => {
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

  it('suy ra DLX, DLQ và routing key từ tên hàng đợi chính', () => {
    expect(deadLetterNames('third_queue')).toEqual({
      exchange: 'third_queue.dlx',
      queue: 'third_queue.dlq',
      routingKey: 'third_queue.dlq',
    });
  });

  it('khai báo exchange direct bền, DLQ bền có giới hạn lưu giữ và gắn binding', async () => {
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

  it('không bao giờ khai báo hay sửa hàng đợi chính', async () => {
    await assertDeadLetterTopology('amqp://x', 'third_queue');
    const declared = channel.assertQueue.mock.calls.map((c) => c[0]);
    expect(declared).not.toContain('third_queue');
  });

  it('đóng kết nối kể cả khi khai báo thất bại', async () => {
    channel.assertExchange.mockRejectedValueOnce(new Error('denied'));
    await expect(assertDeadLetterTopology('amqp://x', 'third_queue')).rejects.toThrow('denied');
    expect(connection.close).toHaveBeenCalled();
  });

  it('vẫn khởi động khi DLQ đã tồn tại với tham số khác (F-24)', async () => {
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

  it('công bố tham số lưu giữ và lệnh đặt policy một lần (F-24)', () => {
    expect(deadLetterQueueArguments()).toEqual({
      'x-message-ttl': 3_600_000,
      'x-max-length': 5_000,
    });
    expect(deadLetterRetentionPolicyCommand('third_queue')).toBe(
      'rabbitmqctl set_policy third-dlq-retention "^third_queue\\.dlq$" \'{"message-ttl":3600000,"max-length":5000}\' --apply-to queues',
    );
  });

  it('không ném lỗi lúc khởi động khi broker không sẵn sàng (báo cáo F-33)', async () => {
    (connect as unknown as jest.Mock).mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(assertDeadLetterTopologySafe('amqp://x', 'third_queue', 50)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('starting without declaring'));
  });

  it('hết giờ với kết nối broker bị treo thay vì chặn khởi động (báo cáo F-33)', async () => {
    (connect as unknown as jest.Mock).mockReturnValueOnce(new Promise(() => undefined));
    await expect(assertDeadLetterTopologySafe('amqp://x', 'third_queue', 10)).resolves.toBeNull();
  });

  it('dựng lệnh policy của broker cho hàng đợi chính', () => {
    expect(deadLetterPolicyCommand('third_queue')).toBe(
      'rabbitmqctl set_policy third-dlx "^third_queue$" \'{"dead-letter-exchange":"third_queue.dlx","dead-letter-routing-key":"third_queue.dlq"}\' --apply-to queues',
    );
  });
});
