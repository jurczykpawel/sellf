/** The checkout session of a tab survives a reload for the same buyer and product only. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeRememberedCheckoutSession, forgetCheckoutSession, ownCheckoutSession, readRememberedCheckoutSession, rememberCheckoutSession, managedSessionKey, readManagedSession } from '@/lib/checkout/remembered-session';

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

  it('names the guest pair as own for the account that signed in, never to be continued', () => {
    rememberCheckoutSession('course', null, pair);
    expect(readRememberedCheckoutSession('course', 'user-a')).toEqual({ ...pair, closed: true });
    expect(ownCheckoutSession('course')).toEqual(pair);
  });

  it('does not give the pair of an account to a guest', () => {
    rememberCheckoutSession('course', 'user-a', pair);
    expect(readRememberedCheckoutSession('course', null)).toBeUndefined();
  });

  it('gives a Managed guest session to the account that signed in', () => {
    const local = new Map([[managedSessionKey('course'), JSON.stringify({ ...pair, userId: null })]]);
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => local.get(key) ?? null } });
    expect(readManagedSession('course', 'user-a')).toEqual({ ...pair, userId: null });
    local.set(managedSessionKey('course'), JSON.stringify({ ...pair, userId: 'user-b' }));
    expect(readManagedSession('course', 'user-a')).toBeNull();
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

  it('keeps the pair for the page when the browser refuses storage', () => {
    vi.stubGlobal('window', { get sessionStorage(): Storage { throw new Error('blocked'); } });
    expect(() => rememberCheckoutSession('unstored', null, pair)).not.toThrow();
    closeRememberedCheckoutSession('unstored');
    expect(readRememberedCheckoutSession('unstored', null)).toEqual({ ...pair, closed: true });
    expect(() => forgetCheckoutSession('unstored')).not.toThrow();
    expect(readRememberedCheckoutSession('unstored', null)).toBeUndefined();
  });
});
