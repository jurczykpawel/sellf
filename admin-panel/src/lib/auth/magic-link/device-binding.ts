import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { isSessionWriteAllowed } from '@/lib/security/session-write-guard';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';

/**
 * Binds an email sign-in link to the browser that asked for it. The browser holds a random device
 * cookie; the link carries only its hash (`b`). A mail scanner that opens the link has no cookie,
 * so it cannot use the one-time token (the callback shows a button instead). No `server-only`:
 * `src/proxy.ts` imports this module.
 */
/** Plain cookie name: plain-HTTP and localhost shops. */
export const DEVICE_COOKIE = 'sf_ml_dev';
/**
 * Name on an HTTPS production shop. `__Host-` makes the browser refuse the cookie unless it is Secure,
 * Path=/ and host-only, so a sister subdomain cannot plant a value under this name and sign a victim
 * into its own account (login CSRF, W461v finding 3). Such a shop never reads the plain name.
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
 * The device cookie this request may use to open a link: the current name only. A cookie the proxy
 * created in this very request counts as none.
 */
function heldDeviceCookie(headers: Headers): string | undefined {
  if (headers.get(MINTED_HEADER) === '1') return undefined;
  return cookieValueFromHeader(headers.get('cookie'), currentCookieName());
}

/** The binding of the browser behind a request (API route or Server Component headers), for routes that send a link. */
export function deviceBindingFromRequest(headers: Headers): string | undefined {
  return deviceBindingFor(cookieValueFromHeader(headers.get('cookie'), currentCookieName()));
}

/** Order metadata key: the device hash of the browser that placed the order. */
export const ORDER_DEVICE_KEY = 'sf_device';

/** The hash saved with an order, so its payment link signs in that browser without a click and no other. */
export function orderDeviceBinding(metadata: Record<string, unknown> | null | undefined): string | undefined {
  const saved = metadata?.[ORDER_DEVICE_KEY];
  return typeof saved === 'string' && BASE64URL_43.test(saved) ? saved : undefined;
}

/** Metadata for a new order: empty unless the shop's own page sent the request and holds the cookie. */
export function orderDeviceMetadata(request: Request): Record<string, string> {
  const binding = isSessionWriteAllowed(request) ? deviceBindingFromRequest(request.headers) : undefined;
  return binding ? { [ORDER_DEVICE_KEY]: binding } : {};
}

export type DeviceLinkMatch = 'bound' | 'no_binding' | 'no_cookie' | 'mismatch';

/**
 * Whether an email link's `b` belongs to this browser. A cookie the proxy created in this very request
 * counts as none: the browser had no cookie when it opened the link (`no_cookie`, not `mismatch`).
 */
export function deviceLinkMatch(binding: string | null | undefined, headers: Headers): DeviceLinkMatch {
  if (!binding) return 'no_binding';
  const held = heldDeviceCookie(headers);
  if (!held) return 'no_cookie';
  return linkMatchesDevice(binding, held) ? 'bound' : 'mismatch';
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
