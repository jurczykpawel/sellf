import { afterEach, expect, it, vi } from 'vitest';
import {
  forgetFinishedSession, managedSessionKey, readManagedSession, readRememberedCheckoutSession,
  rememberCheckoutSession, renewalSessionKey,
} from '@/lib/checkout/remembered-session';

afterEach(() => vi.unstubAllGlobals());

it('clears only the finished renewal when an ordinary cart for the product is open', () => {
  const values = new Map<string,string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  vi.stubGlobal('window', { sessionStorage: storage, localStorage: storage });
  const slug = 'course-' + crypto.randomUUID(), user = crypto.randomUUID();
  const ordinary = { clientSecret: 'cs_test_sale_secret_x', bindingToken: 'sale' };
  const renewal = { clientSecret: 'cs_test_renewal_secret_y', bindingToken: 'renewal' };
  const key = renewalSessionKey(slug);
  rememberCheckoutSession(slug, user, ordinary);
  rememberCheckoutSession(key, user, renewal);
  for (const [scope, session] of [[slug, ordinary], [key, renewal]] as const) {
    storage.setItem(managedSessionKey(scope), JSON.stringify({ userId: user, ...session }));
  }
  expect(readRememberedCheckoutSession(key, user)).toEqual(renewal);
  expect(readManagedSession(key, user)).toMatchObject(renewal);
  forgetFinishedSession(slug, 'cs_test_renewal');
  expect(readRememberedCheckoutSession(key, user)).toBeUndefined();
  expect(readManagedSession(key, user)).toBeNull();
  expect(readRememberedCheckoutSession(slug, user)).toEqual(ordinary);
  expect(readManagedSession(slug, user)).toMatchObject(ordinary);
});
