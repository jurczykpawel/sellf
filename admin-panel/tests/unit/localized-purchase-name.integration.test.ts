/** A buyer who shops in another language reads that language's product name; records keep the base name. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { localizedProductName, localizeProduct } from '@/lib/products/localized-read';
import { buildStripeLineItems } from '@/lib/services/checkout-line-items';
import type { CheckoutLineSpec } from '@/lib/services/checkout-line-items';

const db = createAdminClient();
const slug = `localized-name-${randomUUID()}`;
let id = '';

beforeAll(async () => {
  const { data, error } = await db.from('products').insert({ name: 'Kurs gotowania', slug, price: 100, currency: 'PLN', description: 'Opis po polsku',
    content_config: { localized: { en: { name: 'Cooking course', description: 'English text', image_alt: 'A pan' } } } }).select('id').single();
  if (error) throw error;
  id = data.id;
});
afterAll(async () => { await db.from('products').delete().eq('id', id); });

describe('localized product name', () => {
  it('shows the translation and keeps the base name for records', async () => {
    const product = { id, name: 'Kurs gotowania', description: 'Opis po polsku' };
    expect(await localizeProduct(product, 'en')).toMatchObject({ name: 'Cooking course', description: 'English text', imageAlt: 'A pan', canonical_name: 'Kurs gotowania' });
    expect(await localizeProduct(product, 'pl')).toMatchObject({ name: 'Kurs gotowania', description: 'Opis po polsku' });
    expect(await localizedProductName(db, slug, 'en', 'Kurs gotowania')).toBe('Cooking course');
    expect(await localizedProductName(db, slug, 'pl', 'Kurs gotowania')).toBe('Kurs gotowania');
  });

  it('names the Stripe line in the buyer language', async () => {
    const spec = { productId: id, name: 'Kurs gotowania', description: 'Opis po polsku', quantity: 2, unitAmountMinor: 100, currency: 'pln', isBump: false, vatRate: null, priceIncludesVat: true, taxBehavior: null } as CheckoutLineSpec;
    const [line] = await buildStripeLineItems([spec], { resolveTaxRate: async () => 'txr', texts: { [id]: { name: 'Cooking course' } } });
    expect((line.price_data as { product_data: { name: string } }).product_data.name).toBe('Cooking course × 2');
    expect(spec.name).toBe('Kurs gotowania');
  });
});
