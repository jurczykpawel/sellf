import { useSupabaseBuyerEmails as enableSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
enableSupabaseBuyerEmails();
/**
 * A key mail past the daily per-address limit waits for that limit, not for the mail provider: the
 * queue row says so and is due when the limit resets, and the seller is told that time.
 * @see src/lib/auth/magic-link/address-limit.ts, src/lib/license-keys/license-mail.ts
 */
import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { addressMailRetryAfterSeconds, allowMailToAddress } from '@/lib/auth/magic-link/address-limit';
import { pendingLicenseMail, sendLicenseMail } from '@/lib/license-keys/license-mail';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const token = (email: string) => `${Buffer.from(JSON.stringify({ v: 1, kid: 'k1', tier: null, iat: 1_800_000_000, exp: null, product: 'w391', email, order: `access_${crypto.randomUUID()}` })).toString('base64url')}.signature`;

it('parks a key mail past the daily address limit until that limit resets and reports it @J291', async () => {
  const email = `w391-limit-${crypto.randomUUID()}@example.com`;
  // Limits are counted for real here (test runs skip them otherwise); the address is unique to this test.
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  try {
    for (let i = 0; i < 20; i++) expect(await allowMailToAddress(email)).toBe(true);
    const key = token(email);
    const resetAt = Date.now() + addressMailRetryAfterSeconds() * 1000;

    expect(await sendLicenseMail(db, { userId: null, email, token: key, productSlug: 'w391', productName: 'W391', locale: 'pl' })).toBe('pending');

    const pending = await pendingLicenseMail(db, email, key);
    expect(pending?.reason).toBe('address_limit');
    expect(Math.abs(Date.parse(pending!.retryAt) - resetAt)).toBeLessThan(60_000);
    const row = await db.from('auth_mail_retries').select('last_error,next_attempt_at').eq('email', email).single();
    expect(row.data).toMatchObject({ last_error: 'address_rate_limited', next_attempt_at: expect.any(String) });
  } finally {
    vi.unstubAllEnvs();
    await db.from('auth_mail_retries').delete().eq('email', email);
  }
});

it('describes the daily address limit wherever the panel explains a waiting key mail @J291', () => {
  for (const messages of [pl, en]) {
    const access = messages.admin.users.accessModal as Record<string, string>;
    expect(access.licenseMailPendingAddressLimit).toContain('{time}');
    expect(access.licenseMailPendingRetry).toContain('{time}');
    expect(access).not.toHaveProperty('licenseMailPending');
    expect(messages.settings.buyerEmails.limitsRetry).toMatch(/20/);
  }
});
