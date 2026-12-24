/** Waitlist signup: address limit, session path and request type. @see app/api/waitlist/signup/route.ts */
import { SITE, network, address, product, solved } from './helpers';
import { createClient } from '@supabase/supabase-js';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ email: null as string | null }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => {
  const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  client.auth.getUser = async () => ({ data: { user: session.email ? { email: session.email } : null }, error: null }) as never;
  return client;
} }));
const events = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/services/webhook-service', () => ({ WebhookService: { trigger: vi.fn(async (_: string, data: { customer: { email: string } }) => { events.push(data.customer.email); }) } }));

import { POST } from '@/app/api/waitlist/signup/route';
import { POST as verifyPayment } from '@/app/api/verify-payment/route';

let item: { id: string; slug: string };
beforeAll(async () => { item = await product({ enable_waitlist: true }); });
beforeEach(() => { session.email = null; events.length = 0; });

async function signup(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  const response = await POST(new Request(`${SITE}/api/waitlist/signup`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, ...headers },
    body: JSON.stringify({ productId: item.id, ...body }),
  }));
  return response.status;
}
const guest = async (email: string) => signup({ email, captchaToken: await solved() });

describe('waitlist signup', () => {
  it('records a guest with a solved captcha', async () => {
    network();
    const email = address('wait-guest');
    expect(await guest(email)).toBe(200);
    expect(events).toEqual([email]);
  });

  it('records a signed-in visitor from the shop page', async () => {
    network();
    session.email = address('wait-session');
    expect(await signup({}, { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json; charset=utf-8' })).toBe(200);
    expect(events).toEqual([session.email]);
  });

  it('uses the session address only for a request from the shop itself', async () => {
    network();
    session.email = address('wait-sister');
    expect(await signup({}, { origin: 'https://other.example.com', 'sec-fetch-site': 'same-site' })).toBe(403);
    expect(events).toEqual([]);
  });

  it('reads the media type, not a text containing it', async () => {
    network();
    expect(await signup({ email: address('wait-type') }, { 'content-type': 'text/plain;x=application/json' })).toBe(415);
    const payment = await verifyPayment(new Request(`${SITE}/api/verify-payment`, { method: 'POST', headers: { 'content-type': 'text/plain;x=application/json' }, body: '{}' }) as never);
    expect(payment.status).toBe(415);
  });

  it('takes five a day per address and network, twenty per address', async () => {
    const email = address('wait-limit');
    for (let n = 0; n < 4; n++) {
      network();
      for (let i = 0; i < 5; i++) expect(await guest(email)).toBe(200);
      if (n === 0) expect(await guest(email)).toBe(429);
    }
    network();
    expect(await guest(email)).toBe(429);
    session.email = email;
    expect(await signup({})).toBe(429);
    expect(events).toHaveLength(20);
  });

  it('shares the twenty a day between the +tag variants of one address', async () => {
    const [local, domain] = address('wait-tag').split('@');
    for (let n = 0; n < 4; n++) {
      network();
      for (let i = 0; i < 5; i++) expect(await guest(`${local}+${n}-${i}@${domain}`)).toBe(200);
    }
    network();
    expect(await guest(`${local}+more@${domain}`)).toBe(429);
    expect(await guest(address('wait-plain'))).toBe(200);
  });
});
