import { useSupabaseBuyerEmails as enableSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
enableSupabaseBuyerEmails();
/**
 * Every license key mail states how long the key is valid, whichever path issued it: the purchase
 * mail of a paid order uses the same rule as a manual license or an access grant.
 * @see src/lib/license-keys/license-mail.ts, supabase/templates/magic-link.html
 */
import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { mailOrderLicenses } from '@/lib/license-keys/license-mail';
import { formatTransferDeadline } from '@/lib/orders/transfer-format';
import { waitForEmail } from '../../helpers/mailpit';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const visible = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#43;/g, '+').replace(/\s+/g, ' ');
const token = (claims: Record<string, unknown>) => `${Buffer.from(JSON.stringify({ v: 1, kid: 'k1', tier: null, iat: 1_800_000_000, ...claims })).toString('base64url')}.signature`;

async function withProduct(run: (product: { id: string; name: string }, email: string) => Promise<void>) {
  const email = `w391-mail-${crypto.randomUUID()}@example.com`;
  const { data: product } = await db.from('products').insert({ name: 'W391 yearly', slug: `w391-yearly-${crypto.randomUUID()}`, price: 10, currency: 'PLN' }).select('id,name').single();
  try {
    await run(product!, email);
  } finally {
    const user = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
    if (user) await db.auth.admin.deleteUser(user.id);
    await db.from('products').delete().eq('id', product!.id);
  }
}

it.each(['pl', 'en'] as const)('the purchase key mail states the validity of a time-limited license (%s) @J01', async locale => {
  await withProduct(async (product, email) => {
    const exp = Date.parse('2027-12-12T10:00:00Z') / 1000;
    await mailOrderLicenses(db, { email, userId: null, locale, licenses: [{ productId: product.id, token: token({ product: 'w391', email, order: `pi_${crypto.randomUUID()}`, exp }) }] });
    const text = visible((await waitForEmail(email)).HTML!);
    expect(text).toContain(`${locale === 'pl' ? 'Licencja ważna do' : 'License valid until'}: ${formatTransferDeadline(new Date(exp * 1000).toISOString(), locale)}`);
  });
});

it('the purchase key mail of an unlimited license states no end date @J01', async () => {
  await withProduct(async (product, email) => {
    await mailOrderLicenses(db, { email, userId: null, locale: 'en', licenses: [{ productId: product.id, token: token({ product: 'w391', email, order: `pi_${crypto.randomUUID()}`, exp: null }) }] });
    expect(visible((await waitForEmail(email)).HTML!)).not.toContain('License valid until');
  });
});
