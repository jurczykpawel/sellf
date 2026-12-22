/**
 * The device cookie that binds an email link to the browser that asked for it (W461b).
 * @see src/lib/auth/magic-link/device-binding.ts
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import {
  DEVICE_COOKIE, HOST_DEVICE_COOKIE, deviceBindingFor, deviceBindingFromRequest, deviceLinkMatch, ensureDeviceCookie, linkMatchesDevice, setDeviceCookie, withDeviceBinding,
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

  it('sets an HttpOnly, SameSite=Lax cookie for 30 days, Secure on an HTTPS production shop', () => {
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
    vi.stubEnv('SITE_URL', 'https://shop.example.com');
    const prod = NextResponse.next();
    setDeviceCookie(prod, DEVICE);
    expect(prod.headers.get('set-cookie')).toMatch(/Secure/i);
  });

  describe('__Host- cookie on HTTPS production (W461v finding 3)', () => {
    const https = () => { vi.stubEnv('NODE_ENV', 'production'); vi.stubEnv('SITE_URL', 'https://shop.example.com'); };

    it('sets __Host-sf_ml_dev, Secure, Path=/ and no Domain on an HTTPS production shop', () => {
      https();
      const response = NextResponse.next();
      setDeviceCookie(response, DEVICE);
      const line = response.headers.get('set-cookie')!;
      expect(line.startsWith(`${HOST_DEVICE_COOKIE}=${DEVICE}`)).toBe(true);
      expect(line).toMatch(/Secure/i);
      expect(line).toContain('Path=/');
      expect(line).not.toMatch(/Domain=/i);
    });

    it('keeps the plain name, without Secure, on a plain-HTTP or localhost production shop', () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('SITE_URL', 'http://localhost:3000');
      const response = NextResponse.next();
      setDeviceCookie(response, DEVICE);
      const line = response.headers.get('set-cookie')!;
      expect(line.startsWith(`${DEVICE_COOKIE}=${DEVICE}`)).toBe(true);
      expect(line).not.toMatch(/Secure/i);
    });

    it('gives a browser that has only the old cookie a new __Host- one, and binds new links to it', () => {
      https();
      const request = new NextRequest('https://shop.example.com/pl/login', { headers: { cookie: `${DEVICE_COOKIE}=${DEVICE}` } });
      const headers = new Headers(request.headers);
      const value = ensureDeviceCookie(request, headers)!;
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(deviceBindingFromRequest(headers)).toBe(deviceBindingFor(value));
      expect(ensureDeviceCookie(new NextRequest('https://shop.example.com/', { headers: { cookie: `${HOST_DEVICE_COOKIE}=${DEVICE}` } }), new Headers())).toBeNull();
    });

    it('ignores the old cookie once the browser holds a __Host- one, so a planted old cookie cannot sign it in (W467v-1)', () => {
      https();
      const planted = deviceBindingFor(DEVICE)!;
      const headers = new Headers({ cookie: `${DEVICE_COOKIE}=${DEVICE}; ${HOST_DEVICE_COOKIE}=${'B'.repeat(43)}` });
      expect(deviceLinkMatch(planted, headers)).toBe('mismatch');
      expect(deviceLinkMatch(deviceBindingFor('B'.repeat(43))!, headers)).toBe('bound');
      expect(deviceBindingFromRequest(headers)).toBe(deviceBindingFor('B'.repeat(43)));
    });

    it('until 2026.12.5 still opens a link sent before the update when the browser gets its first __Host- cookie in this request', () => {
      https();
      const legacyLink = deviceBindingFor(DEVICE)!;
      const request = new NextRequest('https://shop.example.com/auth/callback', { headers: { cookie: `${DEVICE_COOKIE}=${DEVICE}` } });
      const headers = new Headers(request.headers);
      ensureDeviceCookie(request, headers);
      expect(deviceLinkMatch(legacyLink, headers)).toBe('bound');
      expect(deviceLinkMatch(deviceBindingFor('C'.repeat(43))!, headers)).toBe('mismatch');
    });
  });

  describe('callback diagnostics', () => {
    it('reads a cookie the proxy only just created as no cookie, not as a mismatch', () => {
      const request = new NextRequest('https://shop.example.com/auth/callback');
      const headers = new Headers(request.headers);
      ensureDeviceCookie(request, headers);
      expect(deviceLinkMatch(deviceBindingFor(DEVICE)!, headers)).toBe('no_cookie');
      expect(deviceLinkMatch(null, headers)).toBe('no_binding');
      expect(deviceLinkMatch(deviceBindingFor(DEVICE)!, new Headers({ cookie: `${DEVICE_COOKIE}=${'B'.repeat(43)}` }))).toBe('mismatch');
      expect(deviceLinkMatch(deviceBindingFor(DEVICE)!, new Headers({ cookie: `${DEVICE_COOKIE}=${DEVICE}` }))).toBe('bound');
    });

    it('ignores a client that claims the cookie was just created', () => {
      const request = new NextRequest('https://shop.example.com/auth/callback', { headers: { cookie: `${DEVICE_COOKIE}=${DEVICE}`, 'x-sellf-device-minted': '1' } });
      const headers = new Headers(request.headers);
      expect(ensureDeviceCookie(request, headers)).toBeNull();
      expect(deviceLinkMatch(deviceBindingFor(DEVICE)!, headers)).toBe('bound');
    });
  });
});
