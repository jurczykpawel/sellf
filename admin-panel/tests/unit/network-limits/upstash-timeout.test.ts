/** An Upstash answer that timed out is counted by the database instead. Real database, Upstash simulated. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const upstash = vi.hoisted(() => ({ reason: undefined as 'timeout' | undefined }));
vi.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => ({}) } }));
vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow() { return {}; }
    async limit() { return { success: true, reset: Date.now() + 1000, reason: upstash.reason }; }
  },
}));

import { checkRateLimitForIdentifier } from '@/lib/rate-limiting';

beforeEach(() => {
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://upstash.invalid');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token');
});
afterEach(() => vi.unstubAllEnvs());

const six = async () => {
  const identifier = `nl:${crypto.randomUUID()}`;
  const answers = [];
  for (let i = 0; i < 6; i++) answers.push(await checkRateLimitForIdentifier('nl_upstash', 5, 60, identifier));
  return answers;
};

describe('limit with Upstash', () => {
  it('is counted by the database when Upstash does not answer in time', async () => {
    upstash.reason = 'timeout';
    expect(await six()).toEqual([true, true, true, true, true, false]);
  });

  it('follows Upstash when it answers', async () => {
    upstash.reason = undefined;
    expect(await six()).toEqual([true, true, true, true, true, true]);
  });
});
