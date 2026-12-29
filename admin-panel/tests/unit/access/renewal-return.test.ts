import { expect, it } from 'vitest';
import { buildLoginMagicLinkRedirect, getLoginReturnPath } from '@/lib/auth/magic-link-redirect';

it.each(['pl','en'])('returns to the same %s renewal after login', locale => {
  const path = '/' + locale + '/checkout/video-1/renew';
  expect(new URL(buildLoginMagicLinkRedirect('http://localhost', path, locale)).searchParams.get('redirect_to')).toBe(path);
  for (const other of [path + '?coupon=abc', path + '/x', path.replace('video-1','..'), path.slice(1)])
    expect(getLoginReturnPath(other)).toBeUndefined();
});
