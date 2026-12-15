/**
 * A buyer without an order (manual or API grant) gets the same customer.locale in access.* as in
 * license.* for that grant: the license's saved language, else the buyer's own (orders, account),
 * else the shop default.
 *
 * @see src/lib/webhooks/customer-locale.ts
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { withCustomerLocale } from '@/lib/webhooks/customer-locale';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
let shop: { id: string; custom_settings: unknown };
let userId: string, productId: string, email: string;

beforeEach(async () => {
  shop = (await db.from('shop_config').select('id,custom_settings').single()).data!;
  expect((await db.from('shop_config').update({ custom_settings: { ...(shop.custom_settings as object), default_locale: 'en' } }).eq('id', shop.id)).error).toBeNull();
  email = `manual-locale-${randomUUID()}@example.com`;
  const user = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { locale: 'pl' } });
  expect(user.error).toBeNull(); userId = user.data.user!.id;
  productId = randomUUID();
  expect((await db.from('products').insert({ id: productId, name: 'Manual locale', slug: `manual-locale-${productId}`, price: 10, currency: 'PLN' })).error).toBeNull();
});
afterEach(async () => {
  await db.from('issued_licenses').delete().eq('product_id', productId);
  await db.from('user_product_access').delete().eq('product_id', productId);
  await db.from('business_events').delete().eq('product_id', productId);
  await db.from('products').delete().eq('id', productId);
  await db.auth.admin.deleteUser(userId);
  await db.from('shop_config').update({ custom_settings: shop.custom_settings }).eq('id', shop.id);
});

async function accessEvent(): Promise<{ customer: { email: string; userId: string }; access: { id: string } }> {
  const grant = await db.from('user_product_access').insert({ user_id: userId, product_id: productId, grant_source: 'manual', license_requested: true }).select('id').single();
  expect(grant.error).toBeNull();
  return { customer: { email, userId }, access: { id: grant.data!.id } };
}

it('uses the buyer account language for access.* of a grant without an order', async () => {
  expect(await withCustomerLocale('access.granted', await accessEvent(), db)).toMatchObject({ customer: { locale: 'pl' } });
});

it('uses the language saved with the grant license, as license.* does', async () => {
  expect((await db.auth.admin.updateUserById(userId, { user_metadata: { locale: null } })).error).toBeNull();
  const event = await accessEvent();
  expect((await db.from('issued_licenses').insert({ seller_id: userId, original_seller_id: userId, user_id: userId, product_id: productId, email,
    order_id: `access_${event.access.id}`, access_grant_id: event.access.id, kid: 'locale-test', license_key: 'locale.signature', customer_locale: 'pl' })).error).toBeNull();
  expect(await withCustomerLocale('access.updated', event, db)).toMatchObject({ customer: { locale: 'pl' } });
});
