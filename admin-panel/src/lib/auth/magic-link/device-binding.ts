import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';

/**
 * Binds an email sign-in link to the browser that asked for it. The browser holds a random device
 * cookie; the link carries only its hash (`b`). A mail scanner that opens the link has no cookie,
 * so it cannot use the one-time token (the callback shows a button instead). No `server-only`:
 * `src/proxy.ts` imports this module.
 */
/** Plain cookie name: plain-HTTP and localhost shops, and the name read during the transition. */
export const DEVICE_COOKIE = 'sf_ml_dev';
/**
 * Name on an HTTPS production shop. `__Host-` makes the browser refuse the cookie unless it is Secure,
 * Path=/ and host-only, so a sister subdomain cannot plant a value and sign a victim into its own
 * account (login CSRF, W461v finding 3).
 */
export const HOST_DEVICE_COOKIE = '__Host-sf_ml_dev';
export const DEVICE_BINDING_PARAM = 'b';
/** Set by the proxy on the forwarded request when it created the cookie in that same request. */
const MINTED_HEADER = 'x-sellf-device-minted';
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;

/** HTTPS production shop: the cookie is Secure and carries the `__Host-` name. */
function secureShop(): boolean {
  return process.env.NODE_ENV === 'production' && getCanonicalOriginOrNull()?.startsWith('https:') === true;
}

function currentCookieName(): string {
  return secureShop() ? HOST_DEVICE_COOKIE : DEVICE_COOKIE;
}

/** The link's `b` value for a device cookie value, or undefined when the cookie is absent or malformed. */
export function deviceBindingFor(cookieValue: string | undefined | null): string | undefined {
  if (!cookieValue || !BASE64URL_43.test(cookieValue)) return undefined;
  return createHash('sha256').update(cookieValue).digest('base64url');
}

/** Constant-time check that a link's `b` belongs to the device cookie. */
export function linkMatchesDevice(binding: string | null | undefined, cookieValue: string | undefined | null): boolean {
  const expected = deviceBindingFor(cookieValue);
  if (!expected || !binding || binding.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(binding), Buffer.from(expected));
}

/** Appends `&b=` to the callback URL's existing query; the rest of the URL stays byte for byte. */
export function withDeviceBinding(redirectTo: string, binding?: string): string {
  return binding && BASE64URL_43.test(binding) ? `${redirectTo}&${DEVICE_BINDING_PARAM}=${binding}` : redirectTo;
}

function cookieValueFromHeader(header: string | null, name: string): string | undefined {
  const match = header?.split(/;\s*/).filter(part => part.startsWith(`${name}=`)).pop();
  const value = match?.slice(name.length + 1);
  return value && BASE64URL_43.test(value) ? value : undefined;
}

/**
 * The device cookie values of a request, current name first. The plain name is still read on an HTTPS
 * shop so a link sent before the `__Host-` cookie existed opens without a click (transition, until 2027.1).
 */
function deviceCookies(headers: Headers): string[] {
  const header = headers.get('cookie');
  const names = [...new Set([currentCookieName(), DEVICE_COOKIE])];
  return names.flatMap(name => cookieValueFromHeader(header, name) ?? []);
}

/** The binding of the browser behind a request (API route or Server Component headers), for routes that send a link. */
export function deviceBindingFromRequest(headers: Headers): string | undefined {
  return deviceBindingFor(deviceCookies(headers)[0]);
}

export type DeviceLinkMatch = 'bound' | 'no_binding' | 'no_cookie' | 'mismatch';

/**
 * Whether an email link's `b` belongs to this browser. A cookie the proxy created in this very request
 * counts as none: the browser had no cookie when it opened the link (`no_cookie`, not `mismatch`).
 */
export function deviceLinkMatch(binding: string | null | undefined, headers: Headers): DeviceLinkMatch {
  if (!binding) return 'no_binding';
  const values = deviceCookies(headers);
  const held = headers.get(MINTED_HEADER) === '1' ? values.slice(1) : values;
  if (!held.length) return 'no_cookie';
  return held.some(value => linkMatchesDevice(binding, value)) ? 'bound' : 'mismatch';
}

/**
 * Null when the request already has a valid device cookie under the current name. Otherwise a fresh
 * value, also written into the forwarded request headers (with a marker that it is new) so a Server
 * Component in this same request already sees it.
 */
export function ensureDeviceCookie(request: NextRequest, requestHeaders: Headers): string | null {
  requestHeaders.delete(MINTED_HEADER);
  const name = currentCookieName();
  if (cookieValueFromHeader(request.headers.get('cookie'), name)) return null;
  const value = randomBytes(32).toString('base64url');
  const others = (request.headers.get('cookie') ?? '').split(/;\s*/).filter(part => part && !part.startsWith(`${name}=`));
  requestHeaders.set('cookie', [...others, `${name}=${value}`].join('; '));
  requestHeaders.set(MINTED_HEADER, '1');
  return value;
}

export function setDeviceCookie(response: NextResponse, value: string): void {
  response.cookies.set({
    name: currentCookieName(),
    value,
    httpOnly: true,
    secure: secureShop(),
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}
