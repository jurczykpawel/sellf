import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
import { visibleMailText, waitForEmail, searchMessages } from '../../helpers/mailpit';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { issueAccessLicense, updateGrantAccess } from '@/lib/license-keys/access';
import * as buyerEmailPolicy from '@/lib/auth/magic-link/buyer-email-policy';
import * as licenseMail from '@/lib/license-keys/license-mail';
import { issueLicense } from '@/lib/license-keys/issue';
import { mutateAccess } from '@/lib/services/business-events';
import { parseLicenseClaims } from '@/lib/license-keys/format';
import { formatTransferDeadline } from '@/lib/orders/transfer-format';
import { buildLicenseIssuedWebhookData, type LicenseIssuedDeliveryData, type RevokedLicenseRow } from '@/lib/services/license-revoke-webhook-payload';
import { enrichBuyerWebhook } from '@/lib/webhooks/buyer-notifications';
import type { Database } from '@/types/database';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
useSupabaseBuyerEmails();
const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
let seller: string, buyer: string, email: string;
const buyers: string[] = [], emails: string[] = [];
const product = randomUUID();
const actor = () => ({ type: 'user' as const, id: seller });
const issue = (accessId: string) => issueAccessLicense(db, { userId: buyer, productId: product, accessId, actorUserId: seller, source: 'manual', origin: process.env.SITE_URL!, license: { locale: 'pl' } });

beforeAll(async () => {
  const owner = await db.auth.admin.createUser({ email: `access-owner-${randomUUID()}@example.com`, email_confirm: true });
  expect(owner.error).toBeNull(); seller = owner.data.user!.id;
  await storeSellerKey(db, { sellerId: seller, ...generateSellerKeypair(), custody: 'managed' });
  expect((await db.from('products').insert({ id: product, slug: `access-${product}`, name: 'Licencja dostępu', price: 10, currency: 'PLN', seller_id: seller, issue_license_on_purchase: true, license_tier: 'pro', license_duration_days: 30 })).error).toBeNull();
});
// A fresh buyer per test: Supabase Auth sends at most one email per user per minute.
beforeEach(async () => {
  email = `access-buyer-${randomUUID()}@example.com`;
  const customer = await db.auth.admin.createUser({ email, email_confirm: true });
  expect(customer.error).toBeNull(); buyer = customer.data.user!.id;
  buyers.push(buyer); emails.push(email);
});
afterAll(async () => {
  await db.from('auth_mail_retries').delete().in('email', emails);
  await db.from('issued_licenses').delete().eq('product_id', product);
  await db.from('user_product_access').delete().eq('product_id', product);
  await db.from('products').delete().eq('id', product);
  if (seller) { await db.from('seller_license_keys').delete().eq('seller_id', seller); await db.auth.admin.deleteUser(seller); }
  for (const id of buyers) await db.auth.admin.deleteUser(id);
});

describe('licenses bound to access grants', () => {
  it('issues and mails once, then revokes only the grant license and announces it @J20', async () => {
    const purchased = await issueLicense(db, { productId: product, email, userId: buyer, orderId: `purchase_${randomUUID()}` });
    expect(purchased?.id).toBeTruthy();
    const granted = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: true }, undefined, product).single();
    expect(granted.error).toBeNull();
    const id = granted.data!.id;
    const results = await Promise.all([issue(id), issue(id)]);
    expect(results.some(result => result.ok)).toBe(true);
    const retry = await issue(id);
    expect(retry.ok).toBe(true);
    if (!retry.ok) throw Error(retry.error);
    const claims = parseLicenseClaims(retry.license.token);
    expect(claims).toMatchObject({ tier: 'pro', email, order: `access_${id}` });
    expect(claims!.exp! - claims!.iat).toBe(30 * 86400);
    const mail = await waitForEmail(email);
    expect(mail.HTML).toContain(retry.license.token);
    expect((await searchMessages(email)).filter(message => message.Subject.includes('Licencja dostępu'))).toHaveLength(1);
    const linked = await db.from('issued_licenses').select('id,access_grant_id').eq('access_grant_id', id);
    expect(linked.data).toHaveLength(1);
    expect((await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, id)).error).toBeNull();
    const licenses = await db.from('issued_licenses').select('id,revoked_at').eq('product_id', product);
    expect(licenses.data!.find(row => row.id === purchased!.id)?.revoked_at).toBeNull();
    expect(licenses.data!.find(row => row.id === retry.license.id)?.revoked_at).toBeTruthy();
    const orderHash = createHash('sha256').update(`access_${id}`).digest('hex');
    const crl = await db.rpc('seller_revoked_orders', { seller, hash_prefix: orderHash.slice(0, 4) });
    expect(crl.error).toBeNull();
    expect(crl.data?.map(row => row.order_hash)).toContain(orderHash);
    const events = await db.from('business_events').select('payload').eq('product_id', product).eq('event_type', 'license.revoked');
    expect(events.data).toHaveLength(1);
    expect(JSON.stringify(events.data)).toContain(retry.license.id);
    expect(JSON.stringify(events.data)).not.toContain(retry.license.token);
    const late = await issue(id);
    expect(late.ok).toBe(false);
  });
  it('retains a license on opt-out and creates a new license on a new grant', async () => {
    // The second license mail within a minute waits in the retry queue; the grant itself succeeds.
    const first = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: true }, undefined, product).single();
    expect(first.error).toBeNull();
    const firstLicense = await issue(first.data!.id);
    expect(firstLicense.ok).toBe(true);
    expect((await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: false }, first.data!.id)).error).toBeNull();
    if (!firstLicense.ok) throw Error(firstLicense.error);
    expect((await db.from('issued_licenses').select('revoked_at').eq('id', firstLicense.license.id).single()).data?.revoked_at).toBeNull();
    const second = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: true }, undefined, product).single();
    const secondLicense = await issue(second.data!.id);
    expect(secondLicense.ok).toBe(true);
    if (!secondLicense.ok) throw Error(secondLicense.error);
    expect(secondLicense.license.id).not.toBe(firstLicense.license.id);
    expect(secondLicense.license).toMatchObject({ emailSent: false, emailPending: true });
    expect((await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, second.data!.id)).error).toBeNull();
    expect((await db.from('issued_licenses').select('revoked_at').eq('id', firstLicense.license.id).single()).data?.revoked_at).toBeNull();
  });
  it.each([30, null])('a time-limited grant issues a license that ends with the access (product duration %s days)', async (days) => {
    expect((await db.from('products').update({ license_duration_days: days }).eq('id', product)).error).toBeNull();
    try {
      const accessEnds = new Date(Date.now() + 7 * 86400_000);
      const granted = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: true, access_duration_days: 7, access_expires_at: accessEnds.toISOString() }, undefined, product).single();
      expect(granted.error).toBeNull();
      const issued = await issue(granted.data!.id);
      if (!issued.ok) throw Error(issued.error);
      const claims = parseLicenseClaims(issued.license.token);
      expect(claims!.exp).toBe(Math.floor(accessEnds.getTime() / 1000));
      const saved = await db.from('issued_licenses').select('expires_at').eq('id', issued.license.id).single();
      expect(new Date(saved.data!.expires_at!).getTime()).toBe(claims!.exp! * 1000);
      await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, granted.data!.id);
    } finally {
      await db.from('products').update({ license_duration_days: 30 }).eq('id', product);
    }
  });
  it.each([30, null])('notifications report the expiry of the attached key after an extension (product duration %s days)', async (days) => {
    expect((await db.from('products').update({ license_duration_days: days }).eq('id', product)).error).toBeNull();
    try {
      const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString();
      const granted = await mutateAccess(db, 'grant', buyer, actor(), days ? { issue_license: true, access_expires_at: day(7) } : { issue_license: true }, undefined, product).single();
      expect(granted.error).toBeNull();
      const issued = await issue(granted.data!.id);
      if (!issued.ok) throw Error(issued.error);
      const stored = await db.from('business_events').select('payload').eq('product_id', product).eq('event_type', 'license.issued')
        .eq('payload->licenseRow->>id', issued.license.id).single();
      const event = buildLicenseIssuedWebhookData((stored.data!.payload as { licenseRow: RevokedLicenseRow }).licenseRow, process.env.SITE_URL!);
      if (days) {
        const extended = await updateGrantAccess(db, { userId: buyer, accessId: granted.data!.id, actor: actor(), values: { access_expires_at: day(14) } });
        expect(extended.error).toBeNull();
      }
      for (const name of ['license.issued', 'license.updated']) {
        const sent = await enrichBuyerWebhook(name, event, db) as LicenseIssuedDeliveryData;
        const exp = parseLicenseClaims(sent.licenseKey)!.exp;
        expect(exp === null).toBe(!days);
        if (exp === null) expect(sent.license.expiresAt).toBeNull();
        else expect(Date.parse(sent.license.expiresAt!)).toBe(exp * 1000);
      }
      await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, granted.data!.id);
    } finally {
      await db.from('products').update({ license_duration_days: 30 }).eq('id', product);
    }
  });
  it('a grant ending after the product license period keeps the product period', async () => {
    const granted = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: true, access_expires_at: new Date(Date.now() + 90 * 86400_000).toISOString() }, undefined, product).single();
    expect(granted.error).toBeNull();
    const issued = await issue(granted.data!.id);
    if (!issued.ok) throw Error(issued.error);
    const claims = parseLicenseClaims(issued.license.token);
    expect(claims!.exp! - claims!.iat).toBe(30 * 86400);
    await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, granted.data!.id);
  });
  it('does not issue a license for a grant with issuance disabled', async () => {
    const granted = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: false }, undefined, product).single();
    expect(granted.error).toBeNull();
    expect((await issue(granted.data!.id)).ok).toBe(false);
    expect((await db.from('issued_licenses').select('id').eq('access_grant_id', granted.data!.id)).data).toEqual([]);
    await mutateAccess(db, 'revoke', buyer, actor(), {}, granted.data!.id);
  });
  it('does not cascade a bundle license to its components', async () => {
    const component = randomUUID();
    try {
      expect((await db.from('products').insert({ id: component, slug: component, name: 'Licensed component', price: 1, currency: 'PLN', issue_license_on_purchase: true, seller_id: seller })).error).toBeNull();
      expect((await db.from('products').update({ is_bundle: true }).eq('id', product)).error).toBeNull();
      expect((await db.from('bundle_items').insert({ bundle_product_id: product, component_product_id: component })).error).toBeNull();
      const grant = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: true }, undefined, product).single();
      expect(grant.error).toBeNull();
      expect((await issue(grant.data!.id)).ok).toBe(true);
      expect((await db.from('issued_licenses').select('id').eq('product_id', component)).data).toEqual([]);
      await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, grant.data!.id);
    } finally {
      await db.from('bundle_items').delete().eq('bundle_product_id', product);
      await db.from('products').delete().eq('id', component);
    }
  });
  it('keeps grant mutations unavailable to callers without service access', async () => {
    const anon = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
    expect((await mutateAccess(anon, 'grant', buyer, actor(), { issue_license: true }, undefined, product)).error?.code).toBe('42501');
  });

  it('returns a clear mail failure and retries the same saved key', async () => {
    const grant = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: true }, undefined, product).single();
    expect(grant.error).toBeNull();
    const mail = vi.spyOn(licenseMail, 'sendLicenseMail').mockResolvedValueOnce('failed');
    try {
      const failed = await issue(grant.data!.id);
      expect(failed).toMatchObject({ ok: false, status: 500 });
      const before = await db.from('issued_licenses').select('id').eq('access_grant_id', grant.data!.id).single();
      expect(before.error).toBeNull();
      const retried = await issue(grant.data!.id);
      expect(retried.ok).toBe(true);
      if (!retried.ok) throw Error(retried.error);
      expect(retried.license.id).toBe(before.data!.id);
      expect((await db.from('issued_licenses').select('id').eq('access_grant_id', grant.data!.id)).data).toHaveLength(1);
    } finally {
      mail.mockRestore();
      await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, grant.data!.id);
    }
  });

  describe('a changed access end and the buyer key mail (W396)', () => {
    const DAY = 86400_000;
    // A license bound to the grant without its own mail, so the next mail to this buyer is the replacement.
    async function grantWithLicense(accessExpiresAt: string | null) {
      const granted = await mutateAccess(db, 'grant', buyer, actor(), { issue_license: true, access_expires_at: accessExpiresAt }, undefined, product).single();
      expect(granted.error).toBeNull();
      const id = granted.data!.id;
      const issued = await issueLicense(db, { productId: product, email, userId: buyer, orderId: `access_${id}`, accessGrantId: id, accessExpiresAt });
      expect(issued?.id).toBeTruthy();
      return { id, token: issued!.token };
    }
    const endAt = (id: string, at: Date) => updateGrantAccess(db, { userId: buyer, accessId: id, actor: actor(), values: { access_expires_at: at.toISOString() } });

    it('mails the replacement key once after an earlier end, and not again for the same end', async () => {
      const { id, token } = await grantWithLicense(null);
      const mail = vi.spyOn(licenseMail, 'sendLicenseMail');
      try {
        const ends = new Date(Date.now() + 7 * DAY);
        expect((await endAt(id, ends)).error).toBeNull();
        const replaced = await db.from('issued_licenses').select('license_key').eq('order_id', `access_${id}.1`).single();
        expect(replaced.error).toBeNull();
        const message = await waitForEmail(email);
        expect(message.HTML).toContain(replaced.data!.license_key);
        expect(message.HTML).not.toContain(token);
        expect((await endAt(id, ends)).error).toBeNull();
        expect(mail).toHaveBeenCalledTimes(1);
        expect((await searchMessages(email)).filter(m => m.Subject.includes('Licencja dostępu'))).toHaveLength(1);
      } finally {
        mail.mockRestore();
        await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, id);
      }
    });
    it('mails the re-signed key and its new date once after a later end, and not again for the same end (W425)', async () => {
      const { id, token } = await grantWithLicense(new Date(Date.now() + 7 * DAY).toISOString());
      const mail = vi.spyOn(licenseMail, 'sendLicenseMail');
      try {
        const ends = new Date(Date.now() + 20 * DAY);
        expect((await endAt(id, ends)).error).toBeNull();
        const renewed = await db.from('issued_licenses').select('order_id,license_key').eq('access_grant_id', id);
        expect(renewed.data?.map(license => license.order_id)).toEqual([`access_${id}`]);
        const key = renewed.data![0].license_key;
        expect(key).not.toBe(token);
        expect(parseLicenseClaims(key)?.exp).toBe(Math.floor(ends.getTime() / 1000));
        const message = await waitForEmail(email);
        expect(message.HTML).toContain(key);
        expect(message.HTML).not.toContain(token);
        expect(visibleMailText(message.HTML)).toContain(formatTransferDeadline(new Date(Math.floor(ends.getTime() / 1000) * 1000).toISOString(), 'en'));
        expect((await endAt(id, ends)).error).toBeNull();
        expect(mail).toHaveBeenCalledTimes(1);
        expect((await searchMessages(email)).filter(m => m.Subject.includes('Licencja dostępu'))).toHaveLength(1);
      } finally {
        mail.mockRestore();
        await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, id);
      }
    });
    it('mails each of two successive later ends of the same grant once, keyed by the order and its end (W425b)', async () => {
      const { id } = await grantWithLicense(new Date(Date.now() + 7 * DAY).toISOString());
      const mail = vi.spyOn(licenseMail, 'sendLicenseMail');
      const keyOf = async () => (await db.from('issued_licenses').select('license_key').eq('access_grant_id', id).single()).data!.license_key;
      try {
        const keys: string[] = [];
        for (const days of [20, 40]) {
          expect((await endAt(id, new Date(Date.now() + days * DAY))).error).toBeNull();
          keys.push(await keyOf());
        }
        expect(mail).toHaveBeenCalledTimes(2);
        expect(await mail.mock.results[1].value).toMatch(/^(sent|pending)$/);
        const mailKeys = keys.map(key => licenseMail.licenseMailKey(email, `access_${id}@${parseLicenseClaims(key)!.exp}`));
        expect(new Set(mailKeys).size).toBe(2);
        expect((await db.from('license_mail_receipts').select('mail_key').in('mail_key', mailKeys)).data).toHaveLength(2);
        // The second key reaches the buyer: delivered, or parked for the retry worker after the per-minute auth limit.
        const parked = await db.from('auth_mail_retries').select('data').eq('license_mail_key', mailKeys[1]).maybeSingle();
        const delivered = (await searchMessages(email)).length > 1;
        expect(delivered || (parked.data?.data as Record<string, unknown> | undefined)?.license_key === keys[1]).toBe(true);
        expect((await endAt(id, new Date(parseLicenseClaims(keys[1])!.exp! * 1000))).error).toBeNull();
        expect(mail).toHaveBeenCalledTimes(2);
      } finally {
        mail.mockRestore();
        await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, id);
      }
    });
    it('leaves the re-signed key to the webhook channel when buyer emails are off (W425)', async () => {
      const { id } = await grantWithLicense(new Date(Date.now() + 7 * DAY).toISOString());
      const policy = vi.spyOn(buyerEmailPolicy, 'readBuyerEmailPolicy').mockResolvedValue(false);
      const mail = vi.spyOn(licenseMail, 'sendLicenseMail');
      try {
        expect((await endAt(id, new Date(Date.now() + 20 * DAY))).error).toBeNull();
        expect(mail).toHaveBeenCalledTimes(1);
        expect(await mail.mock.results[0].value).toBe('skipped');
      } finally {
        policy.mockRestore(); mail.mockRestore();
        await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, id);
      }
    });
    it('leaves the replacement key to the webhook channel when buyer emails are off', async () => {
      const { id } = await grantWithLicense(null);
      const policy = vi.spyOn(buyerEmailPolicy, 'readBuyerEmailPolicy').mockResolvedValue(false);
      const mail = vi.spyOn(licenseMail, 'sendLicenseMail');
      try {
        expect((await endAt(id, new Date(Date.now() + 7 * DAY))).error).toBeNull();
        expect(mail).toHaveBeenCalledTimes(1);
        expect(await mail.mock.results[0].value).toBe('skipped');
      } finally {
        policy.mockRestore(); mail.mockRestore();
        await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, id);
      }
    });
    it('keeps the saved access change when the mail fails', async () => {
      const { id } = await grantWithLicense(null);
      const mail = vi.spyOn(licenseMail, 'sendLicenseMail').mockResolvedValue('failed');
      try {
        const ends = new Date(Date.now() + 7 * DAY);
        expect((await endAt(id, ends)).error).toBeNull();
        expect(mail).toHaveBeenCalledTimes(1);
        const saved = await db.from('user_product_access').select('access_expires_at').eq('id', id).single();
        expect(Date.parse(saved.data!.access_expires_at!)).toBe(ends.getTime());
      } finally {
        mail.mockRestore();
        await mutateAccess(db, 'revoke', buyer, actor(), { revoke_license: true }, id);
      }
    });
  });
});
