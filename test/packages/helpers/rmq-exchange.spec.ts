import { Transport } from '@nestjs/microservices';
import {
  replyExchangeFor,
  requestExchange,
  rmqClientProvider,
  rmqServer,
} from '@packages/helpers/rmq-exchange';

const options = { urls: ['amqp://localhost'], queue: 'third_queue' };

describe('exchange theo đích (TS-01)', () => {
  const previous = process.env.RMQ_EXCHANGES;
  afterEach(() => {
    if (previous === undefined) delete process.env.RMQ_EXCHANGES;
    else process.env.RMQ_EXCHANGES = previous;
  });

  it('suy ra exchange request từ tên queue', () => {
    expect(requestExchange('third_queue')).toBe('rpc.third');
  });

  it('chỉ trả lời vào exchange của service được phép gọi', () => {
    expect(replyExchangeFor('reply.gateway.abc', ['gateway'])).toBe('rpc.reply.gateway');
  });

  it.each(['user_queue', 'reply.zzz.1', 'reply.user.1', 'amq.rabbitmq.reply-to.x', ''])(
    'bỏ replyTo lạ %p',
    (replyTo) => expect(replyExchangeFor(replyTo, ['gateway'])).toBeUndefined(),
  );

  it('giữ transport mặc định của Nest khi chưa bật RMQ_EXCHANGES', () => {
    delete process.env.RMQ_EXCHANGES;
    expect(rmqServer(options, ['gateway'])).toEqual({ transport: Transport.RMQ, options });
    expect(rmqClientProvider('C', 'gateway', options)).toMatchObject({ transport: Transport.RMQ });
  });
});
