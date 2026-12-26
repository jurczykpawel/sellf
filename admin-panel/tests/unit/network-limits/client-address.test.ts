/**
 * Where the client address comes from, what counts as one source, and which outbound addresses are internal.
 * The last group runs on the real database limiter; only the request headers are simulated.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => ({ headers: {} as Record<string, string> }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(request.headers) }));

import { extractTrustedClientIp, rateLimitSource } from '@/lib/security/client-ip';
import { isPrivateOrReservedIp } from '@/lib/security/ip-blocklist';
import { checkRateLimit, getRateLimitIdentifier } from '@/lib/rate-limiting';

const address = (entries: Record<string, string>) => extractTrustedClientIp(new Headers(entries));

beforeEach(() => {
  request.headers = {};
  vi.stubEnv('TRUSTED_PROXY', 'true');
  vi.stubEnv('CLIENT_IP_HEADER', '');
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('client address', () => {
  it('comes only from the header the operator names', async () => {
    vi.stubEnv('CLIENT_IP_HEADER', 'cf-connecting-ip');
    const through = async (client: string) => {
      request.headers = { 'x-forwarded-for': '172.70.0.1', 'cf-connecting-ip': client };
      return getRateLimitIdentifier();
    };
    expect(await through('198.51.100.1')).toBe('ip:198.51.100.1');
    expect(await through('198.51.100.2')).toBe('ip:198.51.100.2');
    expect(address({ 'x-forwarded-for': '1.2.3.4' })).toBeNull();
    expect(address({ 'x-real-ip': '1.2.3.4' })).toBeNull();
  });

  it('keeps the usual order without the variable', () => {
    expect(address({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8', 'x-real-ip': '9.9.9.9' })).toBe('5.6.7.8');
    expect(address({ 'x-real-ip': '9.9.9.9' })).toBe('9.9.9.9');
  });

  it('counts a value that is not an IP address as no address', () => {
    expect(address({ 'x-forwarded-for': 'garbage' })).toBeNull();
    expect(address({ 'x-real-ip': '1.2.3.4.5' })).toBeNull();
    vi.stubEnv('CLIENT_IP_HEADER', 'x-nf-client-connection-ip');
    expect(address({ 'x-nf-client-connection-ip': 'garbage' })).toBeNull();
  });

  it('lets a present X-Forwarded-For decide alone', () => {
    expect(address({ 'x-forwarded-for': 'garbage', 'x-real-ip': '9.9.9.9' })).toBeNull();
  });

  it('cuts the port off before reading the address', () => {
    expect(address({ 'x-forwarded-for': '1.2.3.4:5678' })).toBe('1.2.3.4');
    expect(address({ 'x-forwarded-for': '[2001:db8::1]:443' })).toBe('2001:db8::1');
  });

  it('counts each NAT64 client by its own IPv4 address', () => {
    expect(rateLimitSource('64:ff9b::0102:0304')).toBe('1.2.3.4');
    expect(rateLimitSource('64:ff9b::5.6.7.8')).toBe('5.6.7.8');
    expect(rateLimitSource('2001:db8:1:2::7')).toBe('2001:db8:1:2::/64');
  });
});

describe('outbound address blocklist', () => {
  it.each([
    '64:ff9b::a00:5', '64:ff9b::10.0.0.5', '64:ff9b:1::1', '2002:a00:5::1', '::7f00:1', '::a00:5',
    'fe90::1', 'febf::1', 'fec0::1', 'ff02::1', '0:0:0:0:0:ffff:127.0.0.1', 'fc00::1', '::1', '::', '[fe80::1%eth0]',
    'fe80:zz', '1:2:3',
  ])('blocks %s', (ip) => expect(isPrivateOrReservedIp(ip)).toBe(true));

  it.each(['64:ff9b::808:808', '2002:808:808::1', '2606:4700::1111', '::ffff:8.8.8.8', '2001:db8::1'])(
    'allows %s', (ip) => expect(isPrivateOrReservedIp(ip)).toBe(false));
});

describe('requests without a client address', () => {
  const take = async (action: string, userAgent: string) => {
    request.headers = { 'user-agent': userAgent };
    return checkRateLimit(action, 5, 60);
  };

  it('share a second limit twenty times higher in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const action = `nl_shared_${crypto.randomUUID().slice(0, 8)}`;
    let allowed = 0;
    for (let i = 0; i < 110; i++) if (await take(action, `script-${i}`)) allowed++;
    expect(allowed).toBe(100);
  }, 60_000);

  it('keep the per-browser limit', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const action = `nl_own_${crypto.randomUUID().slice(0, 8)}`;
    for (let i = 0; i < 5; i++) expect(await take(action, 'one')).toBe(true);
    expect(await take(action, 'one')).toBe(false);
    expect(await take(action, 'two')).toBe(true);
  });
});
