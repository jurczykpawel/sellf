/**
 * The same order of buckets with Upstash as the limiter backend: the pair first, and a refused pair
 * leaves the address total untouched. The Upstash client is a counting stand-in.
 * @see src/lib/security/identity-rate-limit.ts
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as { prefix: string; identifier: string; max: number }[]);
vi.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => ({}) } }));
vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow(max: number) { return max; }
    private used = new Map<string, number>();
    constructor(private options: { limiter: number; prefix: string }) {}
    async limit(identifier: string) {
      calls.push({ prefix: this.options.prefix, identifier, max: this.options.limiter });
      const count = (this.used.get(identifier) ?? 0) + 1;
      this.used.set(identifier, count);
      return { success: count <= this.options.limiter, reset: Date.now() + 1000 };
    }
  },
}));

import { allowMailToAddress } from '@/lib/auth/magic-link/address-limit';

beforeEach(() => {
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://upstash.invalid');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test');
  calls.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

it('asks the pair bucket first and leaves the inbox total alone when it refuses', async () => {
  const results = [];
  for (let i = 0; i < 7; i++) results.push(await allowMailToAddress('upstash@example.com', 'ip:10.0.0.1'));
  expect(results).toEqual([true, true, true, true, true, false, false]);
  const prefixes = calls.map(c => c.prefix.replace('ratelimit:', ''));
  expect(prefixes.slice(0, 2)).toEqual(['magic_link_email_ip', 'magic_link_email']);
  expect(calls.filter(c => c.prefix === 'ratelimit:magic_link_email')).toHaveLength(5);
  expect(calls[1]).toMatchObject({ identifier: 'email:upstash@example.com', max: 20 });
  expect(calls[0].max).toBe(5);
});

it('counts a mail without a visitor only against the inbox total', async () => {
  expect(await allowMailToAddress('upstash-server@example.com')).toBe(true);
  expect(calls.map(c => c.prefix)).toEqual(['ratelimit:magic_link_email']);
});
