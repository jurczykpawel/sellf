/** Refused embed requests leave a bounded number of log rows. Real routes, database and limiter. */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

const visitor = vi.hoisted(() => ({ ip: '' }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': visitor.ip }) }));

import { POST as freeAccess } from '@/app/api/embed/free-access/route';
import { POST as checkoutSession } from '@/app/api/embed/checkout-session/route';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = crypto.randomUUID().slice(0, 8);
const origin = 'https://nl-seller.example';

beforeEach(() => {
  visitor.ip = `10.${[0, 1, 2].map(() => Math.floor(Math.random() * 256)).join('.')}`;
  vi.stubEnv('TRUSTED_PROXY', 'true');
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('SELLF_EMBED_ALLOWED_ORIGINS', origin);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => { await db.from('embed_checkout_log').delete().like('product_slug', `nl-%-${run}`); });

const post = (route: (r: Request) => Promise<Response>, body: Record<string, unknown>) =>
  route(new Request('http://localhost/api/embed', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const rows = async (slug: string, status: string) =>
  (await db.from('embed_checkout_log').select('id', { count: 'exact', head: true }).eq('product_slug', slug).eq('status', status)).count;

describe('embed log', () => {
  it('records twenty bot hits of a network and answers the rest the same way', async () => {
    const slug = `nl-bot-${run}`;
    const answers = [];
    for (let i = 0; i < 23; i++) {
      const response = await post(freeAccess, { productSlug: slug, email: 'bot@example.com', website: 'filled' });
      answers.push(`${response.status} ${await response.text()}`);
    }
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).toMatch(/^200 /);
    expect(await rows(slug, 'bot_filtered')).toBe(20);
  }, 30_000);

  it('records refused checkout attempts of a network once in five minutes', async () => {
    const slug = `nl-limit-${run}`;
    // The five minutes are counted from the start of the hour.
    const left = 300_000 - (Date.now() % 300_000);
    if (left < 20_000) await new Promise(resolve => setTimeout(resolve, left + 500));
    const statuses = [];
    for (let i = 0; i < 50; i++) statuses.push((await post(checkoutSession, { productSlug: slug, email: 'buyer@example.com' })).status);
    expect(statuses.filter(s => s === 429)).toHaveLength(20);
    expect(await rows(slug, 'rate_limited')).toBe(1);
  }, 60_000);
});
