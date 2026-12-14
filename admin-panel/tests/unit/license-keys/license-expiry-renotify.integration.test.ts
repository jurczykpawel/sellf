/**
 * A license that expired and announced license.expired announces its next expiry after a new end date.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (W391f: reset_license_expiry_notice, capture_expired_licenses)
 */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, expect, it } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const product = randomUUID();
afterAll(async () => {
  await db.from('business_events').delete().eq('product_id', product);
  await db.from('issued_licenses').delete().eq('product_id', product);
  await db.from('products').delete().eq('id', product);
});

async function expiredEvents(licenseId: string) {
  const { data, error } = await db.from('business_events').select('deduplication_key,payload').eq('event_type', 'license.expired').eq('product_id', product);
  expect(error).toBeNull();
  return data!.filter(row => (row.payload as { licenseRow?: { id?: string } }).licenseRow?.id === licenseId);
}

it('announces license.expired again when an expired license gets a new end date and lapses @J20', async () => {
  expect((await db.from('products').insert({ id: product, name: 'Expiry notice', slug: `expiry-notice-${product}`, price: 10, currency: 'PLN' })).error).toBeNull();
  const saved = await db.from('issued_licenses').insert({ product_id: product, email: `expiry-${product}@example.com`, order_id: `pi_${randomUUID().replaceAll('-', '')}`,
    kid: 'k', license_key: 'payload.signature', original_seller_id: randomUUID(), expires_at: new Date(Date.now() - 60_000).toISOString() }).select('id').single();
  expect(saved.error).toBeNull();
  const id = saved.data!.id as string;

  expect((await db.rpc('capture_expired_licenses')).error).toBeNull();
  expect(await expiredEvents(id)).toHaveLength(1);

  // A new end (an extended grant): the license is active again and will lapse again.
  expect((await db.from('issued_licenses').update({ expires_at: new Date(Date.now() + 1500).toISOString() }).eq('id', id)).error).toBeNull();
  expect((await db.from('issued_licenses').select('expiry_notified_at').eq('id', id).single()).data?.expiry_notified_at).toBeNull();
  await new Promise(resolve => setTimeout(resolve, 2000));

  expect((await db.rpc('capture_expired_licenses')).error).toBeNull();
  const events = await expiredEvents(id);
  expect(events).toHaveLength(2);
  expect(new Set(events.map(event => event.deduplication_key)).size).toBe(2);
});
