/**
 * A grant carries one active license; a later one gets its own numbered order identity, and only after the
 * previous license was revoked. @see supabase/migrations/20261212190000_release_2026_12_1.sql (W391)
 */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, expect, it } from 'vitest';
import { mutateAccess } from '@/lib/services/business-events';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const product = randomUUID();
const users: string[] = [];
afterAll(async () => {
  await db.from('issued_licenses').delete().eq('product_id', product);
  await db.from('user_product_access').delete().eq('product_id', product);
  await db.from('products').delete().eq('id', product);
  for (const id of users) await db.auth.admin.deleteUser(id);
});

it('accepts the next numbered license of a grant only once the previous one is revoked @J20', async () => {
  const buyer = await db.auth.admin.createUser({ email: `w391-grant-${randomUUID()}@example.com`, email_confirm: true });
  expect(buyer.error).toBeNull(); users.push(buyer.data.user!.id);
  const user = buyer.data.user!;
  expect((await db.from('products').insert({ id: product, name: 'W391 grant', slug: `w391-grant-${product}`, price: 10, currency: 'PLN', is_active: true, issue_license_on_purchase: true })).error).toBeNull();
  const grant = await mutateAccess(db, 'grant', user.id, { type: 'user', id: user.id }, { issue_license: true }, undefined, product).single();
  expect(grant.error).toBeNull();
  const id = grant.data!.id;
  const license = (order: string) => ({ seller_id: user.id, product_id: product, email: user.email, user_id: user.id, order_id: order, access_grant_id: id, kid: 'k', license_key: `${order}.sig` });

  expect((await db.from('issued_licenses').insert(license(`access_${id}`))).error).toBeNull();
  expect((await db.from('issued_licenses').insert(license(`access_${id}.1`))).error?.code).toBe('23505');
  expect((await db.from('issued_licenses').insert(license(`access_${id}.x`))).error?.message).toContain('not available');
  expect((await db.from('issued_licenses').insert(license(`access_${randomUUID()}.1`))).error?.message).toContain('not available');

  expect((await db.from('issued_licenses').update({ revoked_at: new Date().toISOString(), revocation_reason: 'manual' }).eq('order_id', `access_${id}`)).error).toBeNull();
  expect((await db.from('issued_licenses').insert(license(`access_${id}.1`))).error).toBeNull();

  // Revoking the access revokes the license it carries now, by its own order identity.
  expect((await mutateAccess(db, 'revoke', user.id, { type: 'user', id: user.id }, { revoke_license: true }, id)).error).toBeNull();
  const rows = await db.from('issued_licenses').select('order_id,revoked_at,revocation_reason').eq('access_grant_id', id).order('order_id');
  expect(rows.data).toEqual([
    expect.objectContaining({ order_id: `access_${id}`, revocation_reason: 'manual' }),
    expect.objectContaining({ order_id: `access_${id}.1`, revocation_reason: 'manual', revoked_at: expect.any(String) }),
  ]);
});
