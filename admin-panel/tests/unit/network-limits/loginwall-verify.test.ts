/** One visitor behind a seller's server does not use up the access checks of its buyers. Real limiter. */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';

const server = vi.hoisted(() => ({ ip: '' }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': server.ip }) }));

import { POST } from '@/app/api/loginwall/verify/route';
import { signGateToken } from '@/lib/loginwall/token';

beforeEach(() => {
  server.ip = `10.${[0, 1, 2].map(() => Math.floor(Math.random() * 256)).join('.')}`;
  vi.stubEnv('TRUSTED_PROXY', 'true');
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => vi.unstubAllEnvs());

const slug = 'nl-no-such-product';
const token = () => signGateToken({ userId: crypto.randomUUID(), authenticated: true, requested: [slug], owned: [slug], secret: process.env.LOGINWALL_SECRET! }).token;
const ask = async (bearer: string) => (await POST(new NextRequest('http://localhost/api/loginwall/verify', {
  method: 'POST', headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify({ product: slug }),
}))).status;
const times = async (count: number, bearer: () => string) => {
  const statuses: number[] = [];
  for (let i = 0; i < count; i += 20) statuses.push(...await Promise.all(Array.from({ length: Math.min(20, count - i) }, () => ask(bearer()))));
  return statuses;
};

describe('login wall access check', () => {
  it('answers two hundred different buyers of one seller server within a minute', async () => {
    expect(new Set(await times(200, token))).toEqual(new Set([200]));
  }, 60_000);

  it('keeps answering buyers while a visitor repeats requests with a made-up token', async () => {
    const junk = await times(200, () => 'made-up');
    expect(junk).toContain(429);
    expect(await ask(token())).toBe(200);
  }, 60_000);

  it('limits one buyer to 120 checks a minute', async () => {
    const one = token();
    const statuses = await times(140, () => one);
    expect(statuses.filter(s => s === 200).length).toBeLessThan(140);
  }, 60_000);

  it('gives server examples that answer "try again" to a limited check, not a refusal', () => {
    const source = readFileSync('src/components/GateSnippetModal.tsx', 'utf8');
    expect(source.match(/429/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(source.match(/503/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });
});
