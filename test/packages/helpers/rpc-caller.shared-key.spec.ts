import { assertRpcCallerLimits, peersWithSharedRpcKey } from '@packages/helpers/rpc-caller.policy';

const KEY = (c: string) => c.repeat(32);
const PAIR_KEYS = {
  RPC_KEY_GATEWAY_THIRD: KEY('g'),
  RPC_KEY_TUTOR_THIRD: KEY('t'),
  RPC_KEY_THIRD_USER: KEY('u'),
};

describe('peersWithSharedRpcKey (L1)', () => {
  it('mỗi cặp một khoá riêng thì không có peer nào dùng chung', () => {
    expect(peersWithSharedRpcKey({ ...PAIR_KEYS })).toEqual([]);
  });

  it('RPC_ACTOR_SECRET còn đặt nhưng mọi cặp đã có khoá thì không bị dùng', () => {
    expect(peersWithSharedRpcKey({ ...PAIR_KEYS, RPC_ACTOR_SECRET: KEY('l') })).toEqual([]);
  });

  it('chỉ có RPC_ACTOR_SECRET thì mọi peer dùng chung', () => {
    expect(peersWithSharedRpcKey({ RPC_ACTOR_SECRET: KEY('l') }).sort()).toEqual([
      'gateway',
      'tutor',
      'user',
    ]);
  });

  it('một cặp còn rơi về khoá cũ thì cặp đó bị liệt kê', () => {
    const env = {
      RPC_KEY_GATEWAY_THIRD: KEY('g'),
      RPC_KEY_TUTOR_THIRD: KEY('t'),
      RPC_ACTOR_SECRET: KEY('l'),
    };
    expect(peersWithSharedRpcKey(env)).toEqual(['user']);
  });

  it('hai cặp đặt cùng một giá trị thì cả hai bị liệt kê', () => {
    const env = { ...PAIR_KEYS, RPC_KEY_TUTOR_THIRD: KEY('g') };
    expect(peersWithSharedRpcKey(env).sort()).toEqual(['gateway', 'tutor']);
  });
});

describe('assertRpcCallerLimits (L1)', () => {
  const legacyOnly = { RPC_ACTOR_SECRET: KEY('l') };

  it('production từ chối khởi động khi còn khoá dùng chung', () => {
    expect(() => assertRpcCallerLimits({ ...legacyOnly, NODE_ENV: 'production' })).toThrow(
      /RPC_ALLOW_LEGACY_KEY/,
    );
  });

  it('production chạy được khi bật RPC_ALLOW_LEGACY_KEY, và trả cảnh báo để log', () => {
    const warning = assertRpcCallerLimits({
      ...legacyOnly,
      NODE_ENV: 'production',
      RPC_ALLOW_LEGACY_KEY: 'true',
    });
    expect(warning).toMatch(/RPC_ACTOR_SECRET/);
  });

  it('ngoài production chỉ cảnh báo', () => {
    expect(assertRpcCallerLimits({ ...legacyOnly, NODE_ENV: 'development' })).toMatch(/gateway/);
  });

  it('đủ khoá riêng thì không cảnh báo, kể cả production', () => {
    expect(assertRpcCallerLimits({ ...PAIR_KEYS, NODE_ENV: 'production' })).toBeUndefined();
  });
});
