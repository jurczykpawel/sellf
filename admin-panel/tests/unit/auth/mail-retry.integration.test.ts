import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
useSupabaseBuyerEmails();
/**
 * A purchase mail refused by the auth mailer (send limit, cooldown) is retried by cron instead of
 * being lost (W147-8, W147-9). Real local database; only the auth mailer call is simulated.
 * @see supabase/migrations/20261110235907_release_2026_11_0_attribution_mail_analytics.sql
 * @see src/lib/auth/magic-link/retry.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const deliverMagicLink = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/deliver', () => ({ deliverMagicLink }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => 'ip:203.0.113.7' }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/services/disposable-email', () => ({ DisposableEmailService: { validateEmail: async () => ({ isValid: true }), isDisposableEmail: async () => false } }));
const eventMailForSlug = vi.hoisted(() => vi.fn());
vi.mock('@/lib/events/mail', () => ({ eventMailForSlug }));
vi.mock('@/lib/embed/checkout-embed', () => ({ getSellfBaseUrl: () => 'https://shop.example.com' }));

import { requestMagicLink } from '@/lib/auth/magic-link/request';
import { runAuthMailRetries, AUTH_MAIL_MAX_ATTEMPTS } from '@/lib/auth/magic-link/retry';
import { sendLicenseMail } from '@/lib/license-keys/license-mail';

/** The payment page names its paid order; this one stands for the verified order (address and language stored with it). */
const paidOrder = vi.hoisted(() => ({ email: '', locale: 'pl' }));
vi.mock('@/lib/auth/magic-link/payment-ref', () => ({ resolvePaymentRefBuyer: async () => ({ ...paidOrder }) }));
const pageRequest = (email: string, locale = 'pl') => {
  Object.assign(paidOrder, { email, locale });
  return { paymentRef: 'cs_test_paid', captchaToken: 'ok', flow: 'post_checkout' as const, locale };
};

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = crypto.randomUUID().slice(0, 8);
const emails: string[] = [];
const rows = (email: string) => db.from('auth_mail_retries').select('*').eq('email', email);
const due = (email: string) => db.from('auth_mail_retries').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('email', email);
// The worker claims every due row in the shared database: count only this test's own address.
const callsFor = (email: string) => deliverMagicLink.mock.calls.filter(([input]) => input.email === email);
const lastCallFor = (email: string) => callsFor(email).at(-1)?.[0];
const paidLink = (email: string) => requestMagicLink({ ...pageRequest(email), productSlug: 'course' });

beforeEach(() => {
  vi.stubEnv('DEMO_MODE', 'false');
  deliverMagicLink.mockReset();
  eventMailForSlug.mockReset().mockResolvedValue({ purchase_product: 'Course', purchase_amount: '10 PLN' });
});
afterAll(async () => { await db.from('auth_mail_retries').delete().in('email', emails); vi.unstubAllEnvs(); });

describe('auth mail retry @J292', () => {
  it('parks a post-payment link refused by the send limit and delivers it on the next cron run @J292', async () => {
    const email = `retry-paid-${run}@example.com`; emails.push(email);
    deliverMagicLink.mockResolvedValueOnce({ ok: false, code: 'rate_limited' });
    expect(await paidLink(email)).toEqual({ ok: false, code: 'rate_limited', queued: true });
    deliverMagicLink.mockResolvedValueOnce({ ok: false, code: 'rate_limited' });
    await paidLink(email);
    const parked = (await rows(email)).data!;
    expect(parked).toHaveLength(1);
    expect(parked[0]).toMatchObject({ kind: 'post_checkout', attempts: 0, last_error: 'rate_limited' });
    expect(new Date(parked[0].next_attempt_at).getTime()).toBeGreaterThan(Date.now());

    await due(email);
    deliverMagicLink.mockResolvedValue({ ok: true });
    await runAuthMailRetries(db);
    expect(lastCallFor(email)).toEqual(expect.objectContaining({ email, redirectTo: parked[0].redirect_to, data: parked[0].data }));
    // Delivered: nothing left to send, only sent markers without purchase details (W336).
    expect((await rows(email)).data!.map(row => ({ given_up: row.given_up_at !== null, last_error: row.last_error, data: row.data })))
      .toEqual([{ given_up: true, last_error: 'sent', data: {} }, { given_up: true, last_error: 'sent', data: {} }]);
  });

  it('a retried post-payment link carries only the purchase details current at delivery @J292', async () => {
    const email = `retry-fresh-${run}@example.com`; emails.push(email);
    eventMailForSlug.mockResolvedValue({
      purchase_product: 'Course', purchase_amount: '10 PLN', event_date: '1 Dec 2026, 18:00', event_online_url: 'https://meet.example.com/room',
    });
    deliverMagicLink.mockResolvedValueOnce({ ok: false, code: 'rate_limited' });
    await paidLink(email);
    expect((await rows(email)).data![0].data).toMatchObject({ event_online_url: 'https://meet.example.com/room' });

    eventMailForSlug.mockResolvedValue({ purchase_product: 'Course', purchase_amount: '10 PLN' });
    await due(email);
    deliverMagicLink.mockResolvedValue({ ok: true });
    await runAuthMailRetries(db);
    expect(lastCallFor(email)).toEqual(expect.objectContaining({ email, data: { locale: 'pl', purchase_product: 'Course', purchase_amount: '10 PLN' } }));
  });

  // W351 (QA3-G U2): the page waited ~8 s and the purchase is still being stored.
  it('a link parked while the purchase is still being stored has its own code and is due in about 20 s', async () => {
    const email = `retry-pending-${run}@example.com`; emails.push(email);
    eventMailForSlug.mockResolvedValue({ purchase_mail_pending: 'true' });
    expect(await paidLink(email)).toEqual({ ok: true, deferred: true });
    expect(callsFor(email)).toHaveLength(0);
    const [row] = (await rows(email)).data!;
    expect(row).toMatchObject({ kind: 'post_checkout', attempts: 0, last_error: 'purchase_pending' });
    const dueIn = new Date(row.next_attempt_at).getTime() - Date.now();
    expect(dueIn).toBeGreaterThan(10_000);
    expect(dueIn).toBeLessThan(40_000);
  });

  // The buyer page says the link follows soon (P2-1): a purchase still being stored is checked again in
  // about 20 s, without using up a mailer attempt (no mail is sent while it waits), within its 30-minute window.
  it('a purchase still being stored at the retry is checked again in about 20 s without using an attempt', async () => {
    const email = `retry-pending-again-${run}@example.com`; emails.push(email);
    eventMailForSlug.mockResolvedValue({ purchase_mail_pending: 'true' });
    await paidLink(email);
    for (let round = 0; round < AUTH_MAIL_MAX_ATTEMPTS + 2; round++) {
      await due(email);
      await runAuthMailRetries(db);
    }
    expect(callsFor(email)).toHaveLength(0);
    const [row] = (await rows(email)).data!;
    expect(row).toMatchObject({ attempts: 0, last_error: 'purchase_pending', given_up_at: null });
    const dueIn = new Date(row.next_attempt_at).getTime() - Date.now();
    expect(dueIn).toBeGreaterThan(10_000);
    expect(dueIn).toBeLessThan(40_000);
  });

  it('a parked link whose purchase was fully refunded or lost in a dispute before the retry is dropped, not mailed', async () => {
    for (const parked of ['pending', 'refused'] as const) {
      const email = `retry-gone-${parked}-${run}@example.com`; emails.push(email);
      if (parked === 'pending') eventMailForSlug.mockResolvedValue({ purchase_mail_pending: 'true' });
      else deliverMagicLink.mockResolvedValueOnce({ ok: false, code: 'rate_limited' });
      await paidLink(email);
      expect((await rows(email)).data).toHaveLength(1);
      // The order no longer stands: the purchase read finds no receipt and nothing pending.
      eventMailForSlug.mockResolvedValue({});
      await due(email);
      deliverMagicLink.mockClear().mockResolvedValue({ ok: true });
      await runAuthMailRetries(db);
      expect(callsFor(email)).toHaveLength(0);
      expect((await rows(email)).data).toEqual([]);
      eventMailForSlug.mockResolvedValue({ purchase_product: 'Course', purchase_amount: '10 PLN' });
    }
  });

  it('a parked link whose purchase never appears leaves the queue after the waiting window, without polling @J292', async () => {
    const email = `retry-never-${run}@example.com`; emails.push(email);
    eventMailForSlug.mockResolvedValue({ purchase_mail_pending: 'true' });
    await paidLink(email);
    expect((await rows(email)).data).toHaveLength(1);
    await db.from('auth_mail_retries').update({ created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(), next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('email', email);

    await runAuthMailRetries(db);
    expect(callsFor(email)).toHaveLength(0);
    expect(eventMailForSlug).toHaveBeenLastCalledWith(email, 'course', 'pl', { wait: false });
    expect((await rows(email)).data).toEqual([]);
  });

  it('claims refused license mails ahead of post-payment links @J292', async () => {
    const prefix = `retry-order-${run}`;
    const older = new Date(Date.now() - 3_600_000).toISOString();
    const parked = Array.from({ length: 21 }, (_, i) => ({ email: `${prefix}-${i}@example.com`, redirect_to: `https://shop.example.com/auth/callback?n=${i}`, kind: 'post_checkout', next_attempt_at: older }));
    const license = { email: `${prefix}-license@example.com`, redirect_to: 'https://shop.example.com/auth/callback?license=1', kind: 'license', next_attempt_at: new Date(Date.now() - 1000).toISOString() };
    emails.push(...parked.map(r => r.email), license.email);
    expect((await db.from('auth_mail_retries').insert([...parked, license])).error).toBeNull();

    const { data: claimed, error } = await db.rpc('claim_auth_mail_retries', { p_limit: 20 });
    expect(error).toBeNull();
    expect((claimed as Array<{ email: string }>).map(r => r.email)).toContain(license.email);
    await db.from('auth_mail_retries').delete().like('email', `${prefix}-%`);
  });

  it('backs off after each refusal and gives up after the last attempt @J292', async () => {
    const email = `retry-backoff-${run}@example.com`; emails.push(email);
    deliverMagicLink.mockResolvedValue({ ok: false, code: 'rate_limited' });
    await paidLink(email);
    for (let i = 1; i <= AUTH_MAIL_MAX_ATTEMPTS; i++) {
      await due(email);
      await runAuthMailRetries(db);
      const [row] = (await rows(email)).data!;
      expect(row.attempts).toBe(i);
      if (i < AUTH_MAIL_MAX_ATTEMPTS) {
        expect(row.given_up_at).toBeNull();
        expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 60_000);
      } else expect(row.given_up_at).not.toBeNull();
    }
  });

  it('does not park interactive login links (the visitor sees the error and retries)', async () => {
    const email = `retry-login-${run}@example.com`; emails.push(email);
    deliverMagicLink.mockResolvedValue({ ok: false, code: 'rate_limited' });
    expect(await requestMagicLink({ email, captchaToken: 'ok', flow: 'login', locale: 'pl' })).toEqual({ ok: false, code: 'rate_limited' });
    expect((await rows(email)).data).toEqual([]);
  });

  it('parks a refused key and discards it if the license is no longer present @J291', async () => {
    const email = `retry-license-${run}@example.com`; emails.push(email);
    const user = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { locale: 'pl' } });
    expect(user.error).toBeNull();
    try {
      deliverMagicLink.mockResolvedValueOnce({ ok: false, code: 'rate_limited' });
      await sendLicenseMail(db, { userId: user.data.user!.id, email, productSlug: 'kit', productName: 'Kit', token: 'payload.signature' });
      const [row] = (await rows(email)).data!;
      expect(row).toMatchObject({ kind: 'license', data: expect.objectContaining({ license_key: 'payload.signature', locale: 'pl' }) });
      await due(email);
      deliverMagicLink.mockResolvedValue({ ok: true });
      deliverMagicLink.mockClear();
      await runAuthMailRetries(db);
      expect(callsFor(email)).toHaveLength(0);
      expect((await rows(email)).data).toEqual([]);
      const meta = (await db.auth.admin.getUserById(user.data.user!.id)).data.user!.user_metadata;
      expect(meta.license_key).toBeUndefined();
    } finally {
      await db.auth.admin.deleteUser(user.data.user!.id);
    }
  });
});
