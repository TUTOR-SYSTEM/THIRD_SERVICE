import { Logger } from '@nestjs/common';
import { connect } from 'amqplib';
import {
  assertDeadLetterTopology,
  assertDeadLetterTopologySafe,
} from '@packages/helpers/rmq-dead-letter.helper';

jest.mock('amqplib', () => ({ connect: jest.fn() }));

describe('DLQ - sự kiện lỗi và kênh đã đóng', () => {
  const handlers: Array<(e: unknown) => void> = [];
  const on = jest.fn((_event: string, handler: (e: unknown) => void) => handlers.push(handler));
  const channel = {
    on,
    assertExchange: jest.fn(),
    assertQueue: jest.fn(),
    bindQueue: jest.fn(),
    close: jest.fn(),
  };
  const connection = { on, createChannel: jest.fn(async () => channel), close: jest.fn() };
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    handlers.length = 0;
    (connect as unknown as jest.Mock).mockResolvedValue(connection);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('vẫn gắn binding trên kênh mới dù kênh cũ đã bị broker đóng', async () => {
    channel.assertQueue.mockRejectedValueOnce(Object.assign(new Error('406'), { code: 406 }));
    channel.close.mockRejectedValueOnce(new Error('đã đóng'));

    await assertDeadLetterTopology('amqp://x', 'q');

    expect(connection.createChannel).toHaveBeenCalledTimes(2);
    expect(channel.bindQueue).toHaveBeenCalledWith('q.dlq', 'q.dlx', 'q.dlq');
  });

  it('lỗi khai báo hàng đợi không phải 406 được ném ra và vẫn đóng kết nối', async () => {
    channel.assertQueue.mockRejectedValueOnce(new Error('mất quyền'));

    await expect(assertDeadLetterTopology('amqp://x', 'q')).rejects.toThrow('mất quyền');
    expect(connection.close).toHaveBeenCalled();
  });

  it('ghi cảnh báo khi kết nối hoặc kênh phát sự kiện error', async () => {
    channel.assertQueue.mockRejectedValueOnce(Object.assign(new Error('406'), { code: 406 }));
    await assertDeadLetterTopology('amqp://x', 'q');
    warn.mockClear();

    handlers.forEach((handler) => {
      handler(new Error('rớt mạng'));
      handler(undefined);
    });

    expect(warn).toHaveBeenCalledTimes(handlers.length * 2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('rớt mạng'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('unknown'));
  });

  it('lỗi không phải Error khi kết nối không làm hỏng quá trình khởi động', async () => {
    (connect as unknown as jest.Mock).mockRejectedValue('chuỗi lỗi');

    await expect(assertDeadLetterTopologySafe('amqp://x', 'q')).resolves.toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});
