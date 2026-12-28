/** The buyer's mail with the new key: one per license and new key, through the same channel as other license mails. */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { licenseShop, sql } from './shop';
import { getMessage, searchMessages } from '../../helpers/mailpit';
import { runLicenseReissue } from '@/lib/license-keys/reissue';
import { runAuthMailRetries } from '@/lib/auth/magic-link/retry';
import { revokeSellerLicenseKey } from '@/lib/actions/license-config';

/** A mailer that refuses chosen addresses, as Supabase Auth does at its limits; the queue is the real one. */
const mailer = vi.hoisted(() => ({ refuse: null as null | ((email: string) => string | null) }));
vi.mock('@/lib/auth/magic-link/request', async original => {
  const real = await original<typeof import('@/lib/auth/magic-link/request')>();
  return { ...real, sendTrustedMagicLink: async (input: Parameters<typeof real.sendTrustedMagicLink>[0]) => {
    const code = mailer.refuse?.(input.email);
    return code ? { ok: false as const, code: code as 'rate_limited', queued: true } : real.sendTrustedMagicLink(input);
  } };
});

const shop = await licenseShop();
const ownAddresses = shop.buyer().replace(/\d+@/, '%@');
let buyerEmails: boolean;
const setBuyerEmails = async (on: boolean) => { await shop.client.from('shop_config').update({ supabase_buyer_emails: on }).not('id', 'is', null).throwOnError(); };
beforeAll(async () => {
  buyerEmails = (await shop.client.from('shop_config').select('supabase_buyer_emails').single()).data!.supabase_buyer_emails === true;
  await setBuyerEmails(true);
});
afterAll(async () => { await setBuyerEmails(buyerEmails); });

// A license mail waiting for the mailer pauses new ones in the whole shop, so rows of other tests are
// set aside for each test and put back after it.
let parked: string[] = [];
beforeEach(async () => {
  const { data } = await shop.client.from('auth_mail_retries').update({ given_up_at: new Date().toISOString() })
    .eq('kind', 'license').eq('last_error', 'rate_limited').is('given_up_at', null).select('id').throwOnError();
  parked = data!.map(row => row.id);
});
afterEach(async () => {
  mailer.refuse = null;
  sql(`DELETE FROM public.auth_mail_retries WHERE email LIKE '${ownAddresses}';`);
  if (parked.length) await shop.client.from('auth_mail_retries').update({ given_up_at: null }).in('id', parked).throwOnError();
});

async function leakAndReissue(issue: () => Promise<{ id: string; token: string }>[]) {
  const leaked = await shop.ownKey();
  const old = [];
  for (const license of issue()) old.push(await license);
  await shop.ownKey();
  await revokeSellerLicenseKey(leaked.kid, true);
  await runLicenseReissue(shop.client);
  return old;
}
/** Mails the sender refused for a moment are delivered by the retry worker. */
async function deliverQueued(email: string) {
  // The auth mailer takes one mail per address a second.
  await new Promise(resolve => setTimeout(resolve, 1100));
  sql(`UPDATE public.auth_mail_retries SET next_attempt_at=now() WHERE email='${email}';`);
  await runAuthMailRetries(shop.client);
}
const mails = async (email: string) => Promise.all((await searchMessages(email)).map(message => getMessage(message.ID)));
const unmailed = (ids: string[]) => sql(`SELECT count(*) FROM public.license_reissues WHERE license_id IN ('${ids.join("','")}') AND mailed_at IS NULL;`);

describe('the mail with a new license key', () => {
  it('tells a buyer of 3 licenses about each, with its product, once', async () => {
    const email = shop.buyer();
    const products = [await shop.product(), await shop.product(), await shop.product()];
    const order = `order_${randomUUID()}`;
    const old = await leakAndReissue(() => products.map(product => shop.issue({ email, productId: product.id, orderId: order })));
    for (let i = 0; i < 8 && (await searchMessages(email)).length < 3; i++) {
      await deliverQueued(email);
      await runLicenseReissue(shop.client);
    }

    const received = await mails(email);
    expect(received).toHaveLength(3);
    for (const [i, license] of old.entries()) {
      const key = (await shop.row(license.id)).license_key;
      const mail = received.find(message => message.HTML!.includes(key))!;
      expect(mail.HTML).toContain(products[i].slug);
      expect(mail.HTML).toContain('Your previous license key stopped working');
    }
    expect(unmailed(old.map(license => license.id))).toBe('0');
  }, 60_000);

  it('writes Polish to a Polish buyer', async () => {
    const email = shop.buyer();
    await leakAndReissue(() => [shop.issue({ email, locale: 'pl' })]);
    const [mail] = await mails(email);
    expect(mail.HTML).toContain('Poprzedni klucz licencyjny przestał działać');
  });

  it('writes in the language of the order when the license itself has none', async () => {
    const email = shop.buyer();
    const id = randomUUID();
    await shop.client.from('payment_transactions').insert({ id, session_id: `cs_${id.replaceAll('-', '')}`, product_id: shop.first.id,
      customer_email: email, amount: 3000, currency: 'PLN', status: 'completed', metadata: { locale: 'pl' } }).throwOnError();
    try {
      const [license] = await leakAndReissue(() => [shop.issue({ email, orderId: id, source: 'purchase' })]);
      expect((await shop.row(license.id)).customer_locale).toBeNull();
      const [mail] = await mails(email);
      expect(mail.HTML).toContain('Poprzedni klucz licencyjny przestał działać');
    } finally {
      await shop.client.from('payment_transactions').delete().eq('id', id).throwOnError();
    }
  });

  it('keeps the sentence out of an ordinary license mail', async () => {
    const email = shop.buyer();
    await shop.ownKey();
    const { token } = await shop.issue({ email });
    const { sendLicenseMail } = await import('@/lib/license-keys/license-mail');
    await sendLicenseMail(shop.client, { userId: null, email, productSlug: shop.first.slug, productName: 'Own', token });
    const [mail] = await mails(email);
    expect(mail.HTML).toContain(token);
    expect(mail.HTML).not.toContain('stopped working');
  });

  it('sends nothing when buyer emails are off, and a license without an address still gets its key', async () => {
    const email = shop.buyer();
    await setBuyerEmails(false);
    try {
      const old = await leakAndReissue(() => [shop.issue({ email }), shop.issue()]);
      expect(await mails(email)).toHaveLength(0);
      expect(unmailed(old.map(license => license.id))).toBe('0');
      const anonymous = await leakAndReissue(() => [shop.issue().then(license => { sql(`UPDATE public.issued_licenses SET email=NULL WHERE id='${license.id}';`); return license; })]);
      expect((await shop.row(anonymous[0].id)).license_key).not.toBe(anonymous[0].token);
      expect(unmailed([anonymous[0].id])).toBe('0');
    } finally {
      await setBuyerEmails(true);
    }
  });

  it('sends a mail that could not be handed over on a later run', async () => {
    const email = shop.buyer();
    const leaked = await shop.ownKey();
    const old = await shop.issue({ email });
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);
    const client = Object.create(shop.client) as typeof shop.client;
    client.rpc = ((name: string, args: never) => name === 'claim_license_mail'
      ? Promise.resolve({ data: null, error: { message: 'unavailable' } })
      : shop.client.rpc(name as never, args)) as typeof client.rpc;
    await runLicenseReissue(client);
    expect(unmailed([old.id])).toBe('1');
    await runLicenseReissue(shop.client);
    expect(unmailed([old.id])).toBe('0');
    expect(await mails(email)).toHaveLength(1);
  });

  it('stops while the mailer refuses and goes on when the queued mail is delivered', async () => {
    let accepted = 2;
    mailer.refuse = email => email.startsWith(ownAddresses.split('%')[0]) && accepted-- <= 0 ? 'rate_limited' : null;
    const leaked = await shop.ownKey();
    const emails = [shop.buyer(), shop.buyer(), shop.buyer(), shop.buyer(), shop.buyer()];
    const ids = [];
    for (const email of emails) ids.push((await shop.issue({ email })).id);
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);

    await runLicenseReissue(shop.client);
    await runLicenseReissue(shop.client);
    // Two sent, one in the queue; the rest are signed and wait with no mail.
    expect(unmailed(ids)).toBe('2');
    expect(sql(`SELECT count(*) FROM public.auth_mail_retries WHERE email LIKE '${ownAddresses}';`)).toBe('1');
    expect(sql(`SELECT count(*) FROM public.license_reissues WHERE license_id IN ('${ids.join("','")}');`)).toBe('5');

    mailer.refuse = null;
    for (const email of emails) sql(`UPDATE public.auth_mail_retries SET next_attempt_at=now() WHERE email='${email}';`);
    await runAuthMailRetries(shop.client);
    await runLicenseReissue(shop.client);
    expect(unmailed(ids)).toBe('0');
    for (const email of emails) expect(await mails(email)).toHaveLength(1);
  });

  it('does not hold other buyers back for one address at its daily limit', async () => {
    const [limited, other] = [shop.buyer(), shop.buyer()];
    mailer.refuse = email => email === limited ? 'address_rate_limited' : null;
    const old = await leakAndReissue(() => [shop.issue({ email: limited }), shop.issue({ email: other })]);
    await runLicenseReissue(shop.client);
    expect(unmailed(old.map(license => license.id))).toBe('0');
    expect(await mails(other)).toHaveLength(1);
    expect(await mails(limited)).toHaveLength(0);
  });
});
