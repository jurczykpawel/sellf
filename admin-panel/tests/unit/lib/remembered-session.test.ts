/** The checkout session of a tab survives a reload for the same buyer and product only. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeRememberedCheckoutSession, forgetCheckoutSession, forgetFinishedSession, ownCheckoutSession, readRememberedCheckoutSession, rememberCheckoutSession, managedSessionKey, readManagedSession } from '@/lib/checkout/remembered-session';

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

afterEach(() => {
  for (const id of [null, 'user-a', 'user-b']) forgetCheckoutSession('course', id);
  vi.unstubAllGlobals();
});

describe('remembered checkout session', () => {
  it('gives the saved pair back for the same product and buyer', () => {
    rememberCheckoutSession('course', null, pair);
    expect(readRememberedCheckoutSession('course', null)).toEqual(pair);
    expect(readRememberedCheckoutSession('other', null)).toBeUndefined();
  });

  it('names a closed session as own and says it must not be continued', () => {
    rememberCheckoutSession('course', 'user-a', pair);
    closeRememberedCheckoutSession('course', pair.clientSecret);
    expect(readRememberedCheckoutSession('course', 'user-a')).toEqual({ ...pair, closed: true });
    expect(ownCheckoutSession('course', 'user-a')).toEqual(pair);
  });

  it('names the guest pair as own for the account that signed in, never to be continued', () => {
    rememberCheckoutSession('course', null, pair);
    expect(readRememberedCheckoutSession('course', 'user-a')).toEqual({ ...pair, closed: true });
    expect(ownCheckoutSession('course', 'user-a')).toEqual(pair);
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

  it('keeps the pair for its buyer when another account opens the same product', () => {
    rememberCheckoutSession('course', 'user-a', pair);
    expect(readRememberedCheckoutSession('course', 'user-b')).toBeUndefined();
    const other = { clientSecret: 'cs_test_b_secret_x', bindingToken: 'signed-b' };
    rememberCheckoutSession('course', 'user-b', other);
    expect(readRememberedCheckoutSession('course', 'user-a')).toEqual(pair);
    expect(ownCheckoutSession('course', 'user-b')).toEqual(other);
    forgetFinishedSession('course', 'cs_test_abc');
    expect(readRememberedCheckoutSession('course', 'user-a')).toBeUndefined();
    expect(readRememberedCheckoutSession('course', 'user-b')).toEqual(other);
  });

  it('prefers the account session and keeps the guest pair available for other buyers', () => {
    const slug = crypto.randomUUID();
    const account = { clientSecret: 'cs_test_account_secret_x', bindingToken: 'account' };
    rememberCheckoutSession(slug, null, pair);
    rememberCheckoutSession(slug, 'buyer', account);
    storage.clear();
    expect(ownCheckoutSession(slug, 'buyer')).toEqual(account);
    expect(ownCheckoutSession(slug, 'next')).toEqual(pair);
    expect(readRememberedCheckoutSession(slug, 'next')).toEqual({ ...pair, closed: true });
    forgetFinishedSession(slug, 'cs_test_account');
    expect(readRememberedCheckoutSession(slug, 'buyer')).toEqual({ ...pair, closed: true });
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
    forgetCheckoutSession('course', null);
    expect(readRememberedCheckoutSession('course', null)).toBeUndefined();
  });

  it('keeps the pair for the page when the browser refuses storage', () => {
    vi.stubGlobal('window', { get sessionStorage(): Storage { throw new Error('blocked'); } });
    expect(() => rememberCheckoutSession('unstored', null, pair)).not.toThrow();
    closeRememberedCheckoutSession('unstored', pair.clientSecret);
    expect(readRememberedCheckoutSession('unstored', null)).toEqual({ ...pair, closed: true });
    expect(() => forgetCheckoutSession('unstored', null)).not.toThrow();
    expect(readRememberedCheckoutSession('unstored', null)).toBeUndefined();
  });
});
