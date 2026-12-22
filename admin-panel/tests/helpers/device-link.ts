import { NextRequest } from 'next/server';
import { DEVICE_COOKIE, deviceBindingFor } from '@/lib/auth/magic-link/device-binding';

const DEVICE = 'A'.repeat(43);

/** A GET of `/auth/callback` as the browser that asked for the link sends it: the link's `b` matches its device cookie. */
export function boundCallbackRequest(url: string): NextRequest {
  if (!new URL(url).searchParams.has('token_hash')) return new NextRequest(url);
  return new NextRequest(`${url}&b=${deviceBindingFor(DEVICE)}`, { headers: { cookie: `${DEVICE_COOKIE}=${DEVICE}` } });
}
