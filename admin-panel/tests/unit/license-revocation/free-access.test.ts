/**
 * Removing access that was claimed for free takes its license with it; bought licenses stay.
 * REQUIRES: Supabase running locally.
 */
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { issueLicense } from '@/lib/license-keys/issue';
import { updateGrantAccess } from '@/lib/license-keys/access';
import { revokeUserAccess } from '@/lib/license-keys/revoke-access';
import { emitFreeAccessLead, sendAddedBundleLicenses } from '@/lib/services/free-access-events';
import { DELETE, GET } from '@/app/api/users/[id]/access/route';

const caller = vi.hoisted(() => ({ admin: '', scopes: [] as string[] }));
const sent = vi.hoisted(() => ({ mails: [] as string[], webhooks: [] as string[] }));
vi.mock('@/lib/license-keys/license-mail', () => ({ sendLicenseMail: async (_: unknown, mail: { token: string }) => { sent.mails.push(mail.token); return 'sent'; },
  mailOrderLicenses: async () => {}, licenseMailKey: (email: string, order: string) => `${email}:${order}` }));
vi.mock('@/lib/services/webhook-service', () => ({ WebhookService: { trigger: async (_: string, payload: { license?: { token: string } }) => { sent.webhooks.push(payload.license?.token ?? ''); } } }));
vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: async () => ({ user: { id: caller.admin } }) }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({
  method: 'api_key', admin: { userId: caller.admin }, apiKey: { id: caller.admin }, scopes: caller.scopes,
  supabase: (await import('@/lib/supabase/admin')).createAdminClient() }) }));

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const sql = (statement: string) => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: statement, encoding: 'utf8' }).trim();
const users: string[] = [], products: string[] = [];
async function account() {
  const created = await db.auth.admin.createUser({ email: `p8a-free-${randomUUID()}@example.com`, email_confirm: true });
  if (created.error) throw created.error;
  users.push(created.data.user.id);
  return created.data.user;
}

beforeAll(async () => {
  caller.admin = (await account()).id;
  sql(`INSERT INTO public.admin_users(user_id) VALUES('${caller.admin}') ON CONFLICT DO NOTHING;`);
  await storeSellerKey(db, { sellerId: caller.admin, ...generateSellerKeypair(), custody: 'managed' });
});
afterAll(async () => {
  const ids = products.map(id => `'${id}'`).join(',');
  sql(`DELETE FROM public.issued_licenses WHERE product_id IN (${ids}); DELETE FROM public.bundle_items WHERE component_product_id IN (${ids}); DELETE FROM public.products WHERE id IN (${ids});
    DELETE FROM public.seller_license_keys WHERE original_seller_id='${caller.admin}';`);
  for (const id of users) await db.auth.admin.deleteUser(id);
});

/** A buyer holding a product claimed for free, with the license that claim issues and a bought one. */
async function claimed() {
  const product = randomUUID(); products.push(product);
  sql(`INSERT INTO public.products(id,name,slug,price,currency,seller_id,issue_license_on_purchase) VALUES('${product}','Free claim','p8a-${product}',0,'PLN','${caller.admin}',true);`);
  const buyer = await account();
  sql(`INSERT INTO public.user_product_access(user_id,product_id) VALUES('${buyer.id}','${product}');`);
  const orders = { free: `free_${buyer.id}_${product}`, bought: `pi_${randomUUID()}` };
  for (const orderId of Object.values(orders)) {
    const license = await issueLicense(db, { productId: product, email: buyer.email!, userId: buyer.id, orderId });
    expect(license).toBeTruthy();
  }
  return { buyer: buyer.id, product, ...orders };
}
type Claim = Awaited<ReturnType<typeof claimed>>;
const revoked = (order: string) => sql(`SELECT revoked_at IS NOT NULL FROM public.issued_licenses WHERE order_id='${order}';`) === 't';
const listed = (order: string) => {
  const hash = createHash('sha256').update(order).digest('hex');
  return sql(`SELECT count(*) FROM public.seller_revoked_orders('${caller.admin}','${hash}');`) === '1';
};
const events = (c: Claim) => Number(sql(`SELECT count(*) FROM public.business_events WHERE event_type='license.revoked' AND product_id='${c.product}';`));
const context = (c: Claim) => ({ params: Promise.resolve({ id: c.buyer }) });
const panelRemove = (c: Claim, revokeLicense: boolean) =>
  DELETE(new NextRequest(`http://localhost/api/users/${c.buyer}/access?product_id=${c.product}&revoke_license=${revokeLicense}`, { method: 'DELETE' }), context(c));
const apiRemove = (c: Claim, ...scopes: string[]) => {
  caller.scopes = scopes;
  return revokeUserAccess(new NextRequest(`http://localhost/api/v1/users/${c.buyer}/access?product_id=${c.product}`, { method: 'DELETE' }), c.buyer);
};

describe('removing free access', () => {
  it('revokes the free license with it, lists it and announces it; the bought one stays', async () => {
    const c = await claimed();
    expect((await panelRemove(c, true)).status).toBe(200);
    expect([revoked(c.free), listed(c.free), events(c)]).toEqual([true, true, 1]);
    expect(revoked(c.bought)).toBe(false);
  });

  it('keeps the license when the administrator unticks revoking it', async () => {
    const c = await claimed();
    expect((await panelRemove(c, false)).status).toBe(200);
    expect(revoked(c.free)).toBe(false);
  });

  it('offers the panel the same choice as for a manual grant', async () => {
    const c = await claimed();
    const response = await GET(new NextRequest(`http://localhost/api/users/${c.buyer}/access`), context(c));
    expect((await response.json()).access).toEqual([expect.objectContaining({ product_id: c.product, has_grant_license: true })]);
  });

  it('warns an API key without licenses:write that the license stays', async () => {
    const c = await claimed();
    const response = await apiRemove(c, 'users:write');
    expect(await response.json()).toMatchObject({ data: { access_revoked: true, license_warning: 'License retained: licenses:write scope required' } });
    expect(revoked(c.free)).toBe(false);
  });

  it('revokes it for an API key with licenses:write', async () => {
    const c = await claimed();
    expect((await apiRemove(c, 'users:write', 'licenses:write')).status).toBe(204);
    expect(revoked(c.free)).toBe(true);
  });
});

/** The buyer claims the same free product (again); returns the license token the mail and the webhook carry. */
async function claim(c: Claim) {
  sql(`INSERT INTO public.user_product_access(user_id,product_id) VALUES('${c.buyer}','${c.product}') ON CONFLICT DO NOTHING;`);
  sent.mails.length = sent.webhooks.length = 0;
  const email = (await db.auth.admin.getUserById(c.buyer)).data.user!.email!;
  expect(await emitFreeAccessLead(db, { product: { id: c.product }, user: { id: c.buyer, email } } as Parameters<typeof emitFreeAccessLead>[1])).toBe(true);
  expect(sent.webhooks).toEqual(sent.mails);
  return sent.mails[0];
}
const license = (token: string) => sql(`SELECT order_id||' '||(revoked_at IS NULL) FROM public.issued_licenses WHERE license_key='${token}';`).split(' ');

describe('claiming a free product again', () => {
  it('gives a working license after access and license were removed, revocable like the first', async () => {
    const c = await claimed();
    const first = await claim(c);
    expect((await panelRemove(c, true)).status).toBe(200);

    const second = await claim(c);
    expect(second).not.toBe(first);
    const [order, working] = license(second);
    expect([working, listed(order), listed(c.free)]).toEqual(['true', false, true]);
    expect(await claim(c)).toBe(second);

    expect((await panelRemove(c, true)).status).toBe(200);
    expect([license(second)[1], listed(order)]).toEqual(['false', true]);
    expect(license(await claim(c))[1]).toBe('true');
  });

  it('sends the same license when a claim is repeated', async () => {
    const c = await claimed();
    expect(await claim(c)).toBe(await claim(c));
    expect(sql(`SELECT count(*) FROM public.issued_licenses WHERE product_id='${c.product}';`)).toBe('2');
  });

  it('keeps a license revoked on its own revoked while the access stays', async () => {
    const c = await claimed();
    await claim(c);
    sql(`UPDATE public.issued_licenses SET revoked_at=now() WHERE order_id='${c.free}';`);
    sent.mails.length = sent.webhooks.length = 0;
    const email = (await db.auth.admin.getUserById(c.buyer)).data.user!.email!;
    expect(await emitFreeAccessLead(db, { product: { id: c.product }, user: { id: c.buyer, email } } as Parameters<typeof emitFreeAccessLead>[1])).toBe(true);
    // The lead is reported without the revoked key, no mail goes out and no new key is issued.
    expect([sent.mails, sent.webhooks]).toEqual([[], ['']]);
    expect(revoked(c.free)).toBe(true);
    expect(sql(`SELECT count(*) FROM public.issued_licenses WHERE product_id='${c.product}';`)).toBe('2');
  });
});

describe('claiming a free bundle again', () => {
  it('binds the bundle license to the new grant, so a shorter access shortens it', async () => {
    const c = await claimed();
    const component = randomUUID(); products.push(component);
    sql(`INSERT INTO public.products(id,name,slug,price,currency,seller_id,issue_license_on_purchase) VALUES('${component}','Part','p8a-${component}',0,'PLN','${caller.admin}',true);
      UPDATE public.products SET is_bundle=true WHERE id='${c.product}';
      INSERT INTO public.bundle_items(bundle_product_id,component_product_id) VALUES('${c.product}','${component}');`);
    const email = (await db.auth.admin.getUserById(c.buyer)).data.user!.email!;
    const input = { product: { id: c.product }, user: { id: c.buyer, email } } as Parameters<typeof emitFreeAccessLead>[1];
    expect((await panelRemove(c, true)).status).toBe(200);
    sql(`INSERT INTO public.user_product_access(user_id,product_id) VALUES('${c.buyer}','${c.product}') ON CONFLICT DO NOTHING;`);
    expect(await emitFreeAccessLead(db, input)).toBe(true);

    const grant = sql(`SELECT id FROM public.user_product_access WHERE user_id='${c.buyer}' AND product_id='${c.product}';`);
    const active = (product: string) => sql(`SELECT coalesce(access_grant_id::text,'none') FROM public.issued_licenses WHERE product_id='${product}' AND order_id='access_${grant}' AND revoked_at IS NULL;`);
    expect(active(c.product)).toBe(grant);
    // The component's key goes under the component's own claim number.
    expect(sql(`SELECT order_id FROM public.issued_licenses WHERE product_id='${component}' AND revoked_at IS NULL;`)).toBe(`free_${c.buyer}_${component}`);

    const end = new Date(Date.now() + 86_400_000).toISOString();
    expect((await updateGrantAccess(db, { userId: c.buyer, accessId: grant, values: { access_expires_at: end }, actor: { type: 'user', id: caller.admin } })).error).toBeNull();
    const expires = sql(`SELECT extract(epoch FROM expires_at)::bigint FROM public.issued_licenses WHERE access_grant_id='${grant}' AND revoked_at IS NULL;`);
    expect(Number(expires)).toBe(Math.floor(Date.parse(end) / 1000));
  });
});

describe('a free bundle component claimed again', () => {
  it('shows no waiting key in the panel once its new key went out with the bundle mail', async () => {
    const bundle = randomUUID(), component = randomUUID(); products.push(bundle, component);
    sql(`INSERT INTO public.products(id,name,slug,price,currency,seller_id,issue_license_on_purchase) VALUES
      ('${component}','Part','p8a-${component}',0,'PLN','${caller.admin}',true),('${bundle}','Set','p8a-${bundle}',0,'PLN','${caller.admin}',true);
      UPDATE public.products SET is_bundle=true WHERE id='${bundle}';
      INSERT INTO public.bundle_items(bundle_product_id,component_product_id) VALUES('${bundle}','${component}');`);
    const buyer = await account();
    const input = { product: { id: bundle }, user: { id: buyer.id, email: buyer.email! } } as Parameters<typeof emitFreeAccessLead>[1];
    const c = { buyer: buyer.id, product: component } as Claim;
    const grant = (product: string) => sql(`INSERT INTO public.user_product_access(user_id,product_id) VALUES('${buyer.id}','${product}');`);
    sql(`INSERT INTO public.user_product_access(user_id,product_id,grant_source) VALUES('${buyer.id}','${bundle}','free');`); grant(component);
    expect(await emitFreeAccessLead(db, input)).toBe(true);
    expect((await panelRemove(c, true)).status).toBe(200);
    grant(component);
    await sendAddedBundleLicenses(db, input);

    expect(sql(`SELECT count(*) FROM public.issued_licenses WHERE product_id='${component}' AND access_grant_id IS NOT NULL AND revoked_at IS NULL;`)).toBe('1');
    const response = await GET(new NextRequest(`http://localhost/api/users/${buyer.id}/access`), context(c));
    const { access } = await response.json() as { access: { license_pending: boolean }[] };
    expect(access.map(row => row.license_pending)).toEqual([false, false]);
  });
});
