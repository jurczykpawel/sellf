import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
useSupabaseBuyerEmails();
/**
 * E3-B1: the buyer's explicit "Resend login link" for a purchase whose license mail carries the link
 * is refused by the auth mailer (429), parked, and must then be delivered by the retry worker — the
 * page promises it. An automatic send of the same purchase stays left to the license mail.
 * Real local database and queue; only the auth mailer and the purchase lookup are simulated.
 * @see src/lib/auth/magic-link/license-link.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const deliverMagicLink = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/deliver', () => ({ deliverMagicLink }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
const eventMailForSlug = vi.hoisted(() => vi.fn());
vi.mock('@/lib/events/mail', () => ({ eventMailForSlug }));
vi.mock('@/lib/embed/checkout-embed', () => ({ getSellfBaseUrl: () => 'https://shop.example.com' }));

import { buildPostCheckoutMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';
import { sendTrustedMagicLink } from '@/lib/auth/magic-link/request';
import { runAuthMailRetries } from '@/lib/auth/magic-link/retry';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = crypto.randomUUID().slice(0, 8);
const emails: string[] = [];
const licensed = { purchase_product: 'Licensed kit', purchase_amount: '10 PLN', license_mail_managed: 'true' };
const callsFor = (email: string) => deliverMagicLink.mock.calls.filter(([input]) => input.email === email);

async function runRetriesUntilClaimed(email: string): Promise<void> {
  for (let cycle = 0; cycle < 20; cycle++) {
    await runAuthMailRetries(db);
    const due = await db.from('auth_mail_retries').select('id').eq('email', email).is('given_up_at', null).lte('next_attempt_at', new Date().toISOString());
    if (!due.data?.length) return;
  }
  throw new Error(`Retry rows for ${email} were never claimed`);
}

beforeEach(() => {
  vi.stubEnv('DEMO_MODE', 'false');
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  deliverMagicLink.mockReset();
  eventMailForSlug.mockReset().mockResolvedValue(licensed);
});
afterAll(async () => {
  await db.from('auth_mail_retries').delete().in('email', emails);
  vi.unstubAllEnvs();
});

describe('resend of a license purchase link refused by the mailer (E3-B1)', () => {
  const redirectFor = (slug: string) => buildPostCheckoutMagicLinkRedirect({ origin: 'https://shop.example.com', productSlug: slug, locale: 'pl', sessionId: undefined, paymentIntentId: undefined });

  it('the queued resend reaches the buyer once the mailer allows it, without internal markers in the mail data', async () => {
    const email = `license-resend-${run}@example.com`; emails.push(email);
    const redirectTo = redirectFor(`kit-${run}`);
    deliverMagicLink.mockResolvedValueOnce({ ok: false, code: 'rate_limited' }).mockResolvedValue({ ok: true });

    const parked = await sendTrustedMagicLink({ retry: 'post_checkout', resend: true, email, redirectTo, data: { ...licensed, locale: 'pl' } });
    expect(parked).toEqual({ ok: false, code: 'rate_limited', queued: true });

    await db.from('auth_mail_retries').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('email', email);
    await runRetriesUntilClaimed(email);

    const calls = callsFor(email);
    expect(calls).toHaveLength(2);
    expect(calls[1][0]).toMatchObject({ email, redirectTo, data: { locale: 'pl', purchase_product: 'Licensed kit' } });
    for (const [input] of calls) expect(Object.keys(input.data)).not.toEqual(expect.arrayContaining(['license_mail_managed']));
    expect(Object.keys(calls[1][0].data).filter(key => key.includes('resend') || key.includes('license_mail'))).toEqual([]);
  });

  it('an automatic send of the same purchase stays left to the license mail, also from the queue', async () => {
    const email = `license-auto-${run}@example.com`; emails.push(email);
    const redirectTo = redirectFor(`kit-auto-${run}`);
    deliverMagicLink.mockResolvedValue({ ok: true });
    expect(await sendTrustedMagicLink({ retry: 'post_checkout', email, redirectTo, data: { ...licensed, locale: 'pl' } })).toEqual({ ok: true, skipped: true });
    // A link parked without the buyer's request (e.g. past the IP limit) is dropped by the worker.
    expect((await db.rpc('queue_auth_mail_retry', { p_email: email, p_redirect_to: redirectTo, p_data: { ...licensed, locale: 'pl' }, p_kind: 'post_checkout', p_error: 'rate_limited' })).error).toBeNull();
    await db.from('auth_mail_retries').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('email', email);
    await runRetriesUntilClaimed(email);
    expect(callsFor(email)).toHaveLength(0);
    expect((await db.from('auth_mail_retries').select('id').eq('email', email)).data).toEqual([]);
  });
});
