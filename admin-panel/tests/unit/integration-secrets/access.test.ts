/** A key without licenses:write changes the access and leaves the buyer's license as it is. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, cleanup, db, makeAdmin, makeKey, makeProduct, sql, tag } from './shop';
import { useSupabaseBuyerEmails as supabaseBuyerEmails } from '../../helpers/buyer-email-setting';
import { searchMessages } from '../../helpers/mailpit';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { PATCH } from '@/app/api/v1/users/[id]/access/[accessId]/route';
import { POST } from '@/app/api/v1/users/[id]/access/route';

supabaseBuyerEmails();
const admin = await makeAdmin();
const narrow = await makeKey(admin.adminId, ['users:write']);
const full = await makeKey(admin.adminId, ['users:write', 'licenses:write']);
cleanup(async () => { await (await db()).from('seller_license_keys').delete().eq('seller_id', admin.userId); });
await storeSellerKey(await db(), { sellerId: admin.userId, ...generateSellerKeypair(), custody: 'managed' });

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

/** A buyer of its own with a grant on a product of its own. */
async function grant(licensed: boolean, licenseDays: number | null = null) {
  const client = await db();
  const email = `secrets-buyer-${tag()}@example.com`;
  const created = await client.auth.admin.createUser({ email, password: randomUUID(), email_confirm: true });
  if (created.error) throw created.error;
  const userId = created.data.user.id;
  cleanup(async () => { await client.auth.admin.deleteUser(userId); });
  const product = await makeProduct({ seller_id: admin.userId, issue_license_on_purchase: licensed, license_tier: 'pro', license_duration_days: licenseDays });
  cleanup(async () => { sql(`DELETE FROM public.issued_licenses WHERE product_id='${product.id}'; DELETE FROM public.user_product_access WHERE product_id='${product.id}'; DELETE FROM public.auth_mail_retries WHERE email='${email}';`); });
  const granted = await call((request: Request) => POST(request as never, { params: Promise.resolve({ id: userId }) }), full.key,
    { method: 'POST', body: { product_id: product.id, access_expires_at: inDays(60) } });
  expect(granted.status).toBe(201);
  return { userId, email, productId: product.id, accessId: granted.body.data.id as string };
}

const patch = (key: string, target: { userId: string; accessId: string }, body: unknown) =>
  call((request: Request) => PATCH(request as never, { params: Promise.resolve({ id: target.userId, accessId: target.accessId }) }), key, { method: 'PATCH', body });
const licenses = async (productId: string) => (await (await db()).from('issued_licenses').select('license_key, expires_at, revoked_at').eq('product_id', productId)).data!;
const mails = async (email: string) => (await searchMessages(email)).length;
const queued = (email: string) => Number(sql(`SELECT count(*) FROM public.auth_mail_retries WHERE email='${email}';`));

describe('changing the end of an access through the API', () => {
  it.each([['shorter', 10], ['longer', 90]])('a key without licenses:write makes it %s and keeps the license', async (_name, days) => {
    const target = await grant(true);
    const before = await licenses(target.productId);
    const sent = [await mails(target.email), queued(target.email)];
    const end = inDays(days);
    const changed = await patch(narrow.key, target, { access_expires_at: end });
    expect(changed.status).toBe(200);
    expect(Date.parse(changed.body.data.expires_at)).toBe(Date.parse(end));
    expect(changed.body.data.license_warning).toBe('License not changed: licenses:write scope required');
    expect(await licenses(target.productId)).toEqual(before);
    expect([await mails(target.email), queued(target.email)]).toEqual(sent);
  });

  it('a key with licenses:write replaces the license of a shortened access', async () => {
    const target = await grant(true);
    const [before] = await licenses(target.productId);
    const changed = await patch(full.key, target, { access_expires_at: inDays(10) });
    expect(changed.status).toBe(200);
    expect(changed.body.data).not.toHaveProperty('license_warning');
    const after = await licenses(target.productId);
    expect(after).toHaveLength(2);
    expect(after.find(row => row.license_key === before.license_key)!.revoked_at).toBeTruthy();
    expect(after.filter(row => !row.revoked_at)).toHaveLength(1);
  });

  it('says nothing when the product duration keeps the license end where it is', async () => {
    const target = await grant(true, 30);
    const before = await licenses(target.productId);
    const changed = await patch(narrow.key, target, { access_expires_at: inDays(90) });
    expect(changed.status).toBe(200);
    expect(changed.body.data).not.toHaveProperty('license_warning');
    expect(await licenses(target.productId)).toEqual(before);
  });

  it('warns when an access cut below the product duration would cut the license', async () => {
    const target = await grant(true, 30);
    const before = await licenses(target.productId);
    const changed = await patch(narrow.key, target, { access_expires_at: inDays(10) });
    expect(changed.body.data.license_warning).toBe('License not changed: licenses:write scope required');
    expect(await licenses(target.productId)).toEqual(before);
  });

  it('an access without a license answers as before', async () => {
    const target = await grant(false);
    const changed = await patch(narrow.key, target, { access_expires_at: inDays(10) });
    expect(changed.status).toBe(200);
    expect(changed.body.data).not.toHaveProperty('license_warning');
  });
});
