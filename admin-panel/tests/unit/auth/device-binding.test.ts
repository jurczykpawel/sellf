/**
 * The device cookie that binds an email link to the browser that asked for it (W461b).
 * @see src/lib/auth/magic-link/device-binding.ts
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import {
  DEVICE_COOKIE, deviceBindingFor, deviceBindingFromRequest, ensureDeviceCookie, linkMatchesDevice, setDeviceCookie, withDeviceBinding,
} from '@/lib/auth/magic-link/device-binding';

const DEVICE = 'A'.repeat(43);

describe('device binding', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('hashes a well-formed cookie value to 43 base64url characters and rejects anything else', () => {
    expect(deviceBindingFor(DEVICE)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(deviceBindingFor(DEVICE)).toBe(deviceBindingFor(DEVICE));
    expect(deviceBindingFor(DEVICE)).not.toBe(deviceBindingFor('B'.repeat(43)));
    for (const bad of [undefined, null, '', 'short', 'A'.repeat(44), `${'A'.repeat(42)}!`]) expect(deviceBindingFor(bad)).toBeUndefined();
  });

  it('matches only the binding of the same cookie', () => {
    const binding = deviceBindingFor(DEVICE)!;
    expect(linkMatchesDevice(binding, DEVICE)).toBe(true);
    expect(linkMatchesDevice(binding, 'B'.repeat(43))).toBe(false);
    expect(linkMatchesDevice(binding, undefined)).toBe(false);
    expect(linkMatchesDevice(null, DEVICE)).toBe(false);
    expect(linkMatchesDevice(binding.slice(1), DEVICE)).toBe(false);
  });

  it('adds b to the existing query without rewriting it, and ignores a malformed binding', () => {
    const link = 'https://shop.example.com/auth/callback?redirect_to=%2Fpl%2Fauth%2Fproduct-access%3Fproduct%3Dcourse';
    const binding = deviceBindingFor(DEVICE)!;
    expect(withDeviceBinding(link, binding)).toBe(`${link}&b=${binding}`);
    expect(withDeviceBinding(link, 'x&evil=1')).toBe(link);
    expect(withDeviceBinding(link)).toBe(link);
  });

  it('creates a cookie for a request without one and shows it to the same request', () => {
    const request = new NextRequest('https://shop.example.com/pl/login', { headers: { cookie: 'theme=dark' } });
    const headers = new Headers(request.headers);
    const value = ensureDeviceCookie(request, headers)!;
    expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(headers.get('cookie')).toBe(`theme=dark; ${DEVICE_COOKIE}=${value}`);
    expect(deviceBindingFromRequest(headers)).toBe(deviceBindingFor(value));
  });

  it('replaces a malformed cookie and leaves a valid one alone', () => {
    const broken = new NextRequest('https://shop.example.com/', { headers: { cookie: `${DEVICE_COOKIE}=oops` } });
    const brokenHeaders = new Headers(broken.headers);
    const value = ensureDeviceCookie(broken, brokenHeaders)!;
    expect(brokenHeaders.get('cookie')).toBe(`${DEVICE_COOKIE}=${value}`);

    const valid = new NextRequest('https://shop.example.com/', { headers: { cookie: `${DEVICE_COOKIE}=${DEVICE}` } });
    const validHeaders = new Headers(valid.headers);
    expect(ensureDeviceCookie(valid, validHeaders)).toBeNull();
    expect(validHeaders.get('cookie')).toBe(`${DEVICE_COOKIE}=${DEVICE}`);
  });

  it('sets an HttpOnly, SameSite=Lax cookie for 30 days, Secure in production', () => {
    const dev = NextResponse.next();
    setDeviceCookie(dev, DEVICE);
    const line = dev.headers.get('set-cookie')!;
    expect(line).toContain(`${DEVICE_COOKIE}=${DEVICE}`);
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/SameSite=lax/i);
    expect(line).toContain('Max-Age=2592000');
    expect(line).toContain('Path=/');
    expect(line).not.toMatch(/Secure/i);

    vi.stubEnv('NODE_ENV', 'production');
    const prod = NextResponse.next();
    setDeviceCookie(prod, DEVICE);
    expect(prod.headers.get('set-cookie')).toMatch(/Secure/i);
  });
});
