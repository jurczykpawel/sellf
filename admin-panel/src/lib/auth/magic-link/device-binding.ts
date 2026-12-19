import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';

/**
 * Binds an email sign-in link to the browser that asked for it. The browser holds a random device
 * cookie; the link carries only its hash (`b`). A mail scanner that opens the link has no cookie,
 * so it cannot use the one-time token (the callback shows a button instead). No `server-only`:
 * `src/proxy.ts` imports this module.
 */
export const DEVICE_COOKIE = 'sf_ml_dev';
export const DEVICE_BINDING_PARAM = 'b';
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;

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

function cookieValueFromHeader(header: string | null): string | undefined {
  const match = header?.split(/;\s*/).filter(part => part.startsWith(`${DEVICE_COOKIE}=`)).pop();
  const value = match?.slice(DEVICE_COOKIE.length + 1);
  return value && BASE64URL_43.test(value) ? value : undefined;
}

/** The binding of the browser behind an API request, for routes that send a link. */
export function deviceBindingFromRequest(headers: Headers): string | undefined {
  return deviceBindingFor(cookieValueFromHeader(headers.get('cookie')));
}

/**
 * Null when the request already has a valid device cookie. Otherwise a fresh value, also written into
 * the forwarded request headers so a Server Component in this same request already sees it.
 */
export function ensureDeviceCookie(request: NextRequest, requestHeaders: Headers): string | null {
  if (cookieValueFromHeader(request.headers.get('cookie'))) return null;
  const value = randomBytes(32).toString('base64url');
  const others = (request.headers.get('cookie') ?? '').split(/;\s*/).filter(part => part && !part.startsWith(`${DEVICE_COOKIE}=`));
  requestHeaders.set('cookie', [...others, `${DEVICE_COOKIE}=${value}`].join('; '));
  return value;
}

export function setDeviceCookie(response: NextResponse, value: string): void {
  response.cookies.set({
    name: DEVICE_COOKIE,
    value,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}
