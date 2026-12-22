import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { extractTrustedClientIp, getClientIp } from '@/lib/security/client-ip';
import { getRateLimitIdentifier } from '@/lib/rate-limiting';

const requestHeaders = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({ headers: requestHeaders }));

function buildHeaders(entries: Record<string, string>): { get(name: string): string | null } {
  const lower = Object.fromEntries(Object.entries(entries).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => lower[name.toLowerCase()] ?? null };
}

describe('extractTrustedClientIp', () => {
  const original = process.env.TRUSTED_PROXY;
  beforeEach(() => {
    delete process.env.TRUSTED_PROXY;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.TRUSTED_PROXY;
    else process.env.TRUSTED_PROXY = original;
  });

  it('returns null when TRUSTED_PROXY is not enabled', () => {
    const headers = buildHeaders({ 'x-forwarded-for': '203.0.113.10' });
    expect(extractTrustedClientIp(headers)).toBeNull();
  });

  it('returns null when TRUSTED_PROXY is set to a non-true value', () => {
    process.env.TRUSTED_PROXY = 'false';
    const headers = buildHeaders({ 'x-forwarded-for': '203.0.113.10' });
    expect(extractTrustedClientIp(headers)).toBeNull();
  });

  it('reads the last X-Forwarded-For hop (proxy-appended real IP)', () => {
    process.env.TRUSTED_PROXY = 'true';
    const headers = buildHeaders({ 'x-forwarded-for': '6.6.6.6, 198.51.100.7, 203.0.113.10' });
    expect(extractTrustedClientIp(headers)).toBe('203.0.113.10');
  });

  it('ignores attacker-supplied first hop in X-Forwarded-For', () => {
    process.env.TRUSTED_PROXY = 'true';
    const headers = buildHeaders({ 'x-forwarded-for': 'spoofed-bogus, 203.0.113.10' });
    expect(extractTrustedClientIp(headers)).toBe('203.0.113.10');
  });

  it('returns single XFF entry as-is when only one hop is present', () => {
    process.env.TRUSTED_PROXY = 'true';
    const headers = buildHeaders({ 'x-forwarded-for': '203.0.113.10' });
    expect(extractTrustedClientIp(headers)).toBe('203.0.113.10');
  });

  it('trims whitespace from XFF entries', () => {
    process.env.TRUSTED_PROXY = 'true';
    const headers = buildHeaders({ 'x-forwarded-for': '198.51.100.7 ,   203.0.113.10  ' });
    expect(extractTrustedClientIp(headers)).toBe('203.0.113.10');
  });

  it('skips empty XFF entries from trailing/double commas', () => {
    process.env.TRUSTED_PROXY = 'true';
    const headers = buildHeaders({ 'x-forwarded-for': '203.0.113.10,,, ' });
    expect(extractTrustedClientIp(headers)).toBe('203.0.113.10');
  });

  it('falls back to X-Real-IP when X-Forwarded-For is absent', () => {
    process.env.TRUSTED_PROXY = 'true';
    const headers = buildHeaders({ 'x-real-ip': '203.0.113.99' });
    expect(extractTrustedClientIp(headers)).toBe('203.0.113.99');
  });

  it('returns null when both XFF and X-Real-IP are missing', () => {
    process.env.TRUSTED_PROXY = 'true';
    const headers = buildHeaders({});
    expect(extractTrustedClientIp(headers)).toBeNull();
  });

  it('returns null when XFF is empty string', () => {
    process.env.TRUSTED_PROXY = 'true';
    const headers = buildHeaders({ 'x-forwarded-for': '' });
    expect(extractTrustedClientIp(headers)).toBeNull();
  });
});

describe('getClientIp', () => {
  const original = process.env.TRUSTED_PROXY;
  beforeEach(() => {
    delete process.env.TRUSTED_PROXY;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.TRUSTED_PROXY;
    else process.env.TRUSTED_PROXY = original;
  });

  it("returns 'unknown' when TRUSTED_PROXY is off, regardless of headers", () => {
    const request = new Request('http://localhost/', {
      headers: { 'x-forwarded-for': '203.0.113.10' },
    });
    expect(getClientIp(request)).toBe('unknown');
  });

  it('returns the last-hop IP when TRUSTED_PROXY is on', () => {
    process.env.TRUSTED_PROXY = 'true';
    const request = new Request('http://localhost/', {
      headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.10' },
    });
    expect(getClientIp(request)).toBe('203.0.113.10');
  });

  it("returns 'unknown' when TRUSTED_PROXY is on but no proxy headers exist", () => {
    process.env.TRUSTED_PROXY = 'true';
    const request = new Request('http://localhost/');
    expect(getClientIp(request)).toBe('unknown');
  });
});

describe('request limits count an IPv6 network as one client', () => {
  afterEach(() => vi.unstubAllEnvs());
  const identifierFor = async (ip: string) => {
    vi.stubEnv('TRUSTED_PROXY', 'true');
    requestHeaders.mockResolvedValue(new Headers({ 'x-forwarded-for': ip }));
    return getRateLimitIdentifier();
  };

  it.each([
    ['2001:db8:1:2::1', '2001:db8:1:2:ffff:ffff:ffff:ffff'],
    ['2001:db8:1:2::1', '2001:0DB8:0001:0002:0:0:0:9'],
    ['2001:db8::1', '2001:db8:0:0:5::'],
    ['fe80::1%eth0', 'fe80::2'],
  ])('%s and %s share a limit', async (one, other) => {
    expect(await identifierFor(one)).toBe(await identifierFor(other));
  });

  it.each([
    ['2001:db8:1:2::1', '2001:db8:1:3::1'],
    ['203.0.113.10', '203.0.113.11'],
    ['::ffff:203.0.113.10', '::ffff:203.0.113.11'],
    ['::ffff:cb00:710a', '::ffff:cb00:710b'],
  ])('%s and %s do not', async (one, other) => {
    expect(await identifierFor(one)).not.toBe(await identifierFor(other));
  });

  it('keeps the IPv4 identifier', async () => {
    expect(await identifierFor('203.0.113.10')).toBe('ip:203.0.113.10');
  });
});
