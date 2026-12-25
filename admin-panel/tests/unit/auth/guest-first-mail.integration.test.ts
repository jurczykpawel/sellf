/** A guest's very first mail is about what they bought or claimed, not about signing up. Real Auth and Mailpit. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sendTrustedMagicLink } from '@/lib/auth/magic-link/request';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildLoginMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';
import { getSellfBaseUrl } from '@/lib/embed/checkout-embed';

const db = createAdminClient();
const mailpit = process.env.MAILPIT_URL!;
const tag = randomUUID().slice(0, 8);
let shop = '';
let before: { id: string; supabase_buyer_emails: boolean };
const emails: string[] = [];

async function firstMail(data: Record<string, string>) {
  const email = `first-mail-${randomUUID()}@example.com`;
  emails.push(email);
  const redirectTo = buildLoginMagicLinkRedirect(getSellfBaseUrl(), undefined, "en");
  expect(await sendTrustedMagicLink({ email, redirectTo, data })).toEqual({ ok: true });
  for (let i = 0; i < 50; i++) {
    const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    if (found.messages?.length) {
      const mail = await (await fetch(`${mailpit}/api/v1/message/${found.messages[0].ID}`)).json();
      return { subject: mail.Subject as string, html: mail.HTML as string };
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('No mail');
}

beforeAll(async () => {
  // Purchase content reaches Auth mails only with buyer emails on.
  const { data } = await db.from('shop_config').select('id,shop_name,supabase_buyer_emails').single();
  shop = data!.shop_name;
  before = data!;
  await db.from('shop_config').update({ supabase_buyer_emails: true }).eq('id', before.id);
});
afterAll(async () => {
  await db.from('shop_config').update({ supabase_buyer_emails: before.supabase_buyer_emails }).eq('id', before.id);
  const { data } = await db.auth.admin.listUsers({ perPage: 1000 });
  for (const user of data.users.filter(u => emails.includes(u.email!))) await db.auth.admin.deleteUser(user.id);
});

describe('first mail of a new guest', () => {
  it('after a payment: purchase subject with product and shop, a button that opens the purchase', async () => {
    const mail = await firstMail({ locale: 'pl', purchase_product: `Kurs ${tag}`, purchase_amount: '100,00 zł' });
    expect(mail.subject).toBe(`Dziękujemy za zakup: Kurs ${tag} (${shop})`);
    expect(mail.html).toContain('Dziękujemy za zakup!');
    expect(mail.html).toContain(shop);
    expect(mail.html).toMatch(/>\s*Otwórz zakup\s*</);
  });

  it('a free or fully discounted product: an order for that product', async () => {
    const mail = await firstMail({ locale: 'en', purchase_product: `Guide ${tag}` });
    expect(mail.subject).toBe(`Your order: Guide ${tag} (${shop})`);
    expect(mail.html).toContain('Thank you for your order!');
    expect(mail.html).toMatch(/>\s*Open your product\s*</);
    expect(mail.html).not.toContain('signing up');
  });

  it('a registration without a product stays as it was', async () => {
    const mail = await firstMail({ locale: 'en' });
    expect(mail.subject).toBe('Confirm your email');
    expect(mail.html).toContain('Thank you for signing up');
    expect(mail.html).toMatch(/>\s*Confirm email\s*</);
  });
});
