/**
 * Address limits count the address + network pair first and the address alone second, so one network
 * cannot use up a buyer's allowance. Real local database and real limiter; only the request headers,
 * the captcha and the outgoing mail are simulated.
 * @see src/lib/security/identity-rate-limit.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';

const visitor = vi.hoisted(() => ({ ip: '' }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': visitor.ip }) }));
const deliverMagicLink = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/deliver', () => ({ deliverMagicLink }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/services/disposable-email', () => ({ DisposableEmailService: { validateEmail: async () => ({ isValid: true, isDisposable: false }), isDisposableEmail: async () => false } }));
vi.mock('@/lib/events/mail', () => ({ eventMailForSlug: async () => ({ purchase_product: 'Course' }) }));
vi.mock('@/lib/embed/checkout-embed', () => ({ getSellfBaseUrl: () => 'https://shop.example.com' }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({ collect_terms_of_service: false }) }));
vi.mock('@/lib/orders/transfer-mail', () => ({ sendOrderNotice: async () => ({ sent: false }) }));
vi.mock('@/lib/orders/bank-transfer-service', () => ({ dispatchTransferEvent: async () => undefined }));
vi.mock('next/server', async importOriginal => ({ ...await importOriginal<typeof import('next/server')>(), after: () => undefined }));

import { NextRequest } from 'next/server';
import { POST as placeTransfer } from '@/app/api/orders/bank-transfer/route';
import { requestMagicLink, sendTrustedMagicLink } from '@/lib/auth/magic-link/request';

useSupabaseBuyerEmails();

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = crypto.randomUUID().slice(0, 8);
/** A network nobody else in the shared database has used. */
const network = () => `10.${[0, 1, 2].map(() => Math.floor(Math.random() * 256)).join('.')}`;
const redirectTo = 'https://shop.example.com/auth/callback?flow=login';
const delivered = (inbox: string) => deliverMagicLink.mock.calls.filter(([input]) => input.email === inbox).length;

beforeEach(() => {
  vi.stubEnv('DEMO_MODE', 'false');
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('TRUSTED_PROXY', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  deliverMagicLink.mockReset().mockResolvedValue({ ok: true });
});
afterAll(() => vi.unstubAllEnvs());

/** A sign-in form submitted from `ip`. */
function requestLink(email: string, ip: string) {
  visitor.ip = ip;
  return requestMagicLink({ email, flow: 'login', captchaToken: 'solved' });
}
/** `count` requests from as many networks as the per-network allowance needs. */
async function requestFromManyNetworks(email: string, count: number) {
  const results = [];
  let ip = network();
  for (let i = 0; i < count; i++) {
    if (i % 5 === 0) ip = network();
    results.push(await requestLink(email, ip));
  }
  return results;
}

describe('sign-in mails per inbox and network', () => {
  it('lets the buyer in from another network after one network used up its share', async () => {
    const email = `sl1-link-${run}@example.com`, other = network();
    const results = [];
    for (let i = 0; i < 10; i++) results.push(await requestLink(email, other));
    expect(results.filter(r => r.ok)).toHaveLength(5);
    expect(await requestLink(email, network())).toEqual({ ok: true });
  });

  it('refuses the sixth mail of one network with the usual code and retry time', async () => {
    const email = `sl1-sixth-${run}@example.com`, ip = network();
    for (let i = 0; i < 5; i++) expect(await requestLink(email, ip)).toEqual({ ok: true });
    // The request limit of the network (5 per 15 min) answers first on the form; the post-payment page does not use it.
    visitor.ip = ip;
    expect(await sendTrustedMagicLink({ email, redirectTo, visitorRequest: true }))
      .toEqual({ ok: false, code: 'address_rate_limited', retryAfterSeconds: expect.any(Number) });
  });

  it('parks a purchase mail refused for one network and still sends the mail the shop itself owes', async () => {
    const email = `sl1-park-${run}@example.com`, ip = network();
    for (let i = 0; i < 5; i++) await requestLink(email, ip);
    visitor.ip = ip;
    try {
      expect(await sendTrustedMagicLink({ email, redirectTo, visitorRequest: true, retry: 'license', data: { license_key: 'k' } }))
        .toEqual({ ok: false, code: 'address_rate_limited', queued: true, retryAfterSeconds: expect.any(Number) });
      expect(await sendTrustedMagicLink({ email, redirectTo })).toEqual({ ok: true });
    } finally {
      await db.from('auth_mail_retries').delete().eq('email', email);
    }
  });

  it('keeps the inbox at twenty mails a day across networks, address variants together', async () => {
    const results = [
      ...await requestFromManyNetworks(`sl1.cap.${run}@gmail.com`, 10),
      ...await requestFromManyNetworks(`sl1cap${run}+news@gmail.com`, 15),
    ];
    expect(results.filter(r => r.ok)).toHaveLength(20);
    expect(results.at(-1)).toMatchObject({ ok: false, code: 'address_rate_limited' });
  });

  it('counts mails without a buyer request only against the inbox total', async () => {
    const email = `sl1-server-${run}@example.com`;
    visitor.ip = network();
    const results = [];
    for (let i = 0; i < 21; i++) results.push(await sendTrustedMagicLink({ email, redirectTo }));
    expect(results.filter(r => r.ok)).toHaveLength(20);
  });

  it('holds both limits under parallel requests', async () => {
    const oneNetwork = `sl1-par-one-${run}@example.com`, manyNetworks = `sl1-par-many-${run}@example.com`;
    visitor.ip = network();
    await Promise.all(Array.from({ length: 12 }, () => sendTrustedMagicLink({ email: oneNetwork, redirectTo, visitorRequest: true })));
    expect(delivered(oneNetwork)).toBe(5);
    await Promise.all(Array.from({ length: 30 }, () => sendTrustedMagicLink({ email: manyNetworks, redirectTo })));
    expect(delivered(manyNetworks)).toBe(20);
  });
});

describe('bank transfer orders per address, NIP and network', () => {
  let product = '';
  let config: Record<string, unknown>;
  const buyers: string[] = [];

  beforeAll(async () => {
    config = (await db.from('bank_transfer_config').select('*').single()).data!;
    const saved = await db.from('bank_transfer_config').update({
      bank_transfer_enabled: true, bank_account_holder: 'SL1', bank_account_number: 'PL61109010140000071219812874',
      bank_transfer_max_unpaid_per_email: 100,
    }).eq('id', config.id as string);
    if (saved.error) throw saved.error;
    const created = await db.from('products').insert({
      name: 'SL1 transfer', slug: `sl1-transfer-${run}`, price: 100, currency: 'PLN', is_active: true,
      checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] }] },
    }).select('id').single();
    if (created.error) throw created.error;
    product = created.data.id;
  });
  afterAll(async () => {
    if (product) {
      await db.from('payment_transactions').delete().eq('product_id', product);
      await db.from('products').delete().eq('id', product);
    }
    if (config) await db.from('bank_transfer_config').update(config).eq('id', config.id as string);
  });

  /** A NIP with a valid checksum that no other test uses. */
  function ownNip(): string {
    for (;;) {
      const digits = [5, ...Array.from({ length: 8 }, () => Math.floor(Math.random() * 10))];
      const check = [6, 5, 7, 2, 3, 4, 5, 6, 7].reduce((sum, weight, i) => sum + weight * digits[i], 0) % 11;
      if (check < 10) return `${digits.join('')}${check}`;
    }
  }
  async function order(ip: string, email: string, nip: string, extra: Record<string, unknown> = {}) {
    visitor.ip = ip;
    buyers.push(email);
    const response = await placeTransfer(new NextRequest('https://shop.example.com/api/orders/bank-transfer', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ productId: product, email, captchaToken: 'solved', locale: 'pl', termsAccepted: true,
        moduleValues: { buyer: { type: 'organization', nip, company_name: 'Firma', address: 'Prosta 1', postal_code: '00-001', city: 'Warszawa' } }, ...extra }),
    }));
    return response.status;
  }
  const address = (label: string) => `sl1-${label}-${crypto.randomUUID()}@example.com`;

  it('lets the buyer order after a stranger tried their NIP ten times', async () => {
    const stranger = network(), nip = ownNip(), statuses = [];
    for (let i = 0; i < 10; i++) statuses.push(await order(stranger, address('stranger'), nip));
    expect(statuses).toEqual(Array(10).fill(200));
    expect(await order(network(), address('buyer'), nip)).toBe(200);
  });

  it('lets the buyer order after a stranger tried their address ten times', async () => {
    const email = address('victim'), stranger = network();
    for (let i = 0; i < 10; i++) expect(await order(stranger, email, ownNip())).toBe(200);
    expect(await order(network(), email, ownNip())).toBe(200);
  });

  it('stops at forty orders an hour for one address across networks', async () => {
    const email = address('total'), statuses: number[] = [];
    for (let n = 0; n < 5; n++) {
      const ip = network();
      for (let i = 0; i < 9; i++) statuses.push(await order(ip, email, ownNip()));
    }
    expect(statuses.filter(s => s === 200)).toHaveLength(40);
    expect(statuses.filter(s => s === 429)).toHaveLength(5);
  });

  it('does not count forms that fail the checks', async () => {
    const email = address('typo'), nip = ownNip(), first = network(), second = network();
    for (let i = 0; i < 11; i++) expect(await order(i < 6 ? first : second, email, nip, { couponCode: `SL1-NO-SUCH-${i}` })).toBe(400);
    expect(await order(first, email, nip)).toBe(200);
  });
});
