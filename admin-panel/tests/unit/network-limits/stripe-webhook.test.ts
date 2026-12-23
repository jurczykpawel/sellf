/**
 * The webhook turns away what Stripe cannot have sent before reading it, and counts failed signatures per
 * network. Real route, real signature check, real limiter; only the secret is fixed here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import { NextRequest } from 'next/server';

const sender = vi.hoisted(() => ({ ip: '', signature: undefined as string | undefined }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': sender.ip, ...(sender.signature === undefined ? {} : { 'stripe-signature': sender.signature }) }) }));
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: async () => null,
  verifyWebhookSignature: async (body: string, signature: string) =>
    new Stripe('sk_test_fixture').webhooks.constructEvent(body, signature, 'whsec_fixture'),
}));

import { POST } from '@/app/api/webhooks/stripe/route';

beforeEach(async () => {
  sender.ip = `10.${[0, 1, 2].map(() => Math.floor(Math.random() * 256)).join('.')}`;
  vi.stubEnv('TRUSTED_PROXY', 'true');
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  // The failures of one test have to fall into one counting minute.
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 15_000) await new Promise(resolve => setTimeout(resolve, left + 500));
});
afterEach(() => vi.unstubAllEnvs());

const event = JSON.stringify({ id: `evt_nl_${crypto.randomUUID()}`, object: 'event', type: 'customer.created', data: { object: { object: 'customer', id: 'cus_nl' } } });
const signed = (payload: string, secret = 'whsec_fixture') => Stripe.webhooks.generateTestHeaderString({ payload, secret });
function request(body: string, signature?: string) {
  sender.signature = signature;
  return new NextRequest('http://localhost/api/webhooks/stripe', { method: 'POST', body, headers: signature === undefined ? {} : { 'stripe-signature': signature } });
}

describe('Stripe webhook', () => {
  it('processes a genuine event', async () => {
    expect((await POST(request(event, signed(event)))).status).toBe(200);
  });

  it.each([undefined, 'nonsense', 't=123', 'v1=abc'])('refuses signature header %s without reading the body', async (signature) => {
    const incoming = request('x'.repeat(5 * 1024 * 1024), signature);
    expect((await POST(incoming)).status).toBe(400);
    expect(incoming.bodyUsed).toBe(false);
  });

  it('refuses a network after thirty failed signatures, without reading the body or logging', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (let i = 0; i < 30; i++) expect((await POST(request(event, signed(event, 'whsec_wrong')))).status).toBe(400);
    log.mockClear();
    const incoming = request(event, signed(event, 'whsec_wrong'));
    expect((await POST(incoming)).status).toBe(429);
    expect(incoming.bodyUsed).toBe(false);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
    sender.ip = '10.255.255.254';
    expect((await POST(request(event, signed(event)))).status).toBe(200);
  }, 30_000);
});
