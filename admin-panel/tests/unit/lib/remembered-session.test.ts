/** The checkout session of a tab survives a reload for the same buyer and product only. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeRememberedCheckoutSession, forgetCheckoutSession, ownCheckoutSession, readRememberedCheckoutSession, rememberCheckoutSession } from '@/lib/checkout/remembered-session';

const pair = { clientSecret: 'cs_test_abc_secret_x', bindingToken: 'signed' };
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal('window', { sessionStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  } });
});

describe('remembered checkout session', () => {
  it('gives the saved pair back for the same product and buyer', () => {
    rememberCheckoutSession('course', null, pair);
    expect(readRememberedCheckoutSession('course', null)).toEqual(pair);
    expect(readRememberedCheckoutSession('other', null)).toBeUndefined();
  });

  it('names a closed session as own and says it must not be continued', () => {
    rememberCheckoutSession('course', 'user-a', pair);
    closeRememberedCheckoutSession('course');
    expect(readRememberedCheckoutSession('course', 'user-a')).toEqual({ ...pair, closed: true });
    expect(ownCheckoutSession('course')).toEqual(pair);
  });

  it('drops the pair of another buyer', () => {
    rememberCheckoutSession('course', 'user-a', pair);
    expect(readRememberedCheckoutSession('course', 'user-b')).toBeUndefined();
    expect(storage.size).toBe(0);
  });

  it('drops a value it cannot read', () => {
    storage.set('sellf:checkout-session:course', '{broken');
    expect(readRememberedCheckoutSession('course', null)).toBeUndefined();
    expect(storage.size).toBe(0);
  });

  it('keeps only Checkout Sessions, and forgets on request', () => {
    rememberCheckoutSession('course', null, { clientSecret: 'pi_1_secret_x', bindingToken: 'signed' });
    expect(storage.size).toBe(0);
    rememberCheckoutSession('course', null, pair);
    forgetCheckoutSession('course');
    expect(readRememberedCheckoutSession('course', null)).toBeUndefined();
  });

  it('stays quiet when the browser refuses storage', () => {
    vi.stubGlobal('window', { get sessionStorage(): Storage { throw new Error('blocked'); } });
    expect(() => rememberCheckoutSession('course', null, pair)).not.toThrow();
    expect(readRememberedCheckoutSession('course', null)).toBeUndefined();
    expect(() => forgetCheckoutSession('course')).not.toThrow();
  });
});
