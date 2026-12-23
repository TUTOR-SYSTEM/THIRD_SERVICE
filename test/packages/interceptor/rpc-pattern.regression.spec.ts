import { Controller } from '@nestjs/common';
import { MessagePattern, ServerRMQ } from '@nestjs/microservices';
import { Test } from '@nestjs/testing';
import { RpcSignatureInterceptor } from '../../../src/packages/interceptor/rpc-signature.interceptor';

const read = jest.fn(() => 'value');

@Controller()
class ProbeController {
  @MessagePattern('redis.get')
  get() {
    return read();
  }
}

describe('RpcSignatureInterceptor with a real ServerRMQ', () => {
  it.each(['redis.get', '"redis.get"', ' "redis.get" ', '"redis\\u002eget"'])(
    'does not run the handler for an unsigned %j on a sensitive key',
    async (pattern) => {
      read.mockClear();
      const moduleRef = await Test.createTestingModule({
        controllers: [ProbeController],
      }).compile();
      const server = new ServerRMQ({ noAck: false });
      const channel = { ack: jest.fn(), nack: jest.fn(), sendToQueue: jest.fn() };
      const internals = server as unknown as {
        listen: (done: () => void) => void;
        channel: unknown;
        handleMessage: (message: unknown, ch: unknown) => Promise<void>;
      };
      internals.listen = (done) => {
        internals.channel = channel;
        done();
      };
      const app = moduleRef.createNestMicroservice({ strategy: server });
      app.useGlobalInterceptors(new RpcSignatureInterceptor(['k'.repeat(40)]));
      await app.listen();

      const body = { pattern, data: { key: 'reset-password:abc' }, id: '1' };
      await internals.handleMessage(
        {
          content: Buffer.from(JSON.stringify(body)),
          properties: { replyTo: 'reply', correlationId: '1' },
          fields: {},
        },
        channel,
      );
      await new Promise((resolve) => setImmediate(resolve));

      expect(read).not.toHaveBeenCalled();
    },
  );
});
