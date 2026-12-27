import { afterEach, describe, expect, it } from 'vitest';
import { get, patch, post, supabaseAdmin } from './setup';
import en from '@/messages/en.json';

const db = supabaseAdmin();
const slug = `mode-${crypto.randomUUID()}`;
const slugs = [slug, slug + '-main', slug + '-extra'];
const product = { name: slug, slug, price: 99, currency: 'PLN' };
const managed = { sales_mode: 'managed', stripe_tax_code: 'txcd_20060158' };
let shop: { id: string; default_sales_mode: string; managed_payments_enabled: boolean } | undefined;

async function enableManaged() {
  const { data } = await db.from('shop_config').select('id,default_sales_mode,managed_payments_enabled').single().throwOnError();
  shop = data;
  await db.from('shop_config').update({ default_sales_mode: 'managed', managed_payments_enabled: true }).eq('id', shop.id).throwOnError();
}

afterEach(async () => {
  if (shop) {
    const { id, ...settings } = shop;
    await db.from('shop_config').update(settings).eq('id', id).throwOnError();
    shop = undefined;
  }
  await db.from('products').delete().in('slug', slugs).throwOnError();
});

describe('Product payment mode via v1', () => {
  it('rejects a malformed tax code on create', async () => {
    expect((await post('/api/v1/products', { ...product, stripe_tax_code: 'txcd_123' })).status).toBe(400);
  });

  it('tells an integrator what to do when the database refuses Managed Payments, on create and update', async () => {
    const refusedByShop = (message: string) => ({ status: 400, data: { error: { code: 'VALIDATION_ERROR', details: { _errors: [message] } } } });
    const off = refusedByShop(en.paymentMode.blocked.MANAGED_PAYMENTS_DISABLED);
    const noTaxCode = refusedByShop('Managed Payments needs a Stripe tax code on this product.');

    expect(await post('/api/v1/products', { ...product, ...managed })).toMatchObject(off);
    const created = await post<{ data: { id: string } }>('/api/v1/products', product);
    const path = `/api/v1/products/${created.data.data.id}`;
    expect(await patch(path, managed)).toMatchObject(off);

    await enableManaged();
    expect(await patch(path, { sales_mode: 'managed' })).toMatchObject(noTaxCode);
    await db.from('products').delete().eq('slug', slug).throwOnError();
    expect(await post('/api/v1/products', { ...product, sales_mode: 'managed' })).toMatchObject(noTaxCode);
  });

  it('defaults to direct, reads back the explicit mode and checks partial updates', async () => {
    await enableManaged();
    const created = await post<{ data: { id: string } }>('/api/v1/products', product);
    expect(created.status).toBe(201);
    expect(created.data.data).toMatchObject({ sales_mode: 'direct', stripe_tax_code: null });
    const path = `/api/v1/products/${created.data.data.id}`;
    expect((await patch(path, managed)).status).toBe(200);
    expect((await get(path)).data).toMatchObject({ data: managed });
    expect((await patch(path, { stripe_tax_code: null })).status).toBe(400);
    expect((await patch(path, { allow_custom_price: true })).status).toBe(400);
    expect((await get(path)).data).toMatchObject({ data: managed });
  });

  const net = { price_includes_vat: false, vat_rate: 23 };
  const refused = (code: keyof typeof en.managedCheckout) => ({ status: 400, data: { error: {
    code: 'VALIDATION_ERROR', details: { sales_mode: [en.managedCheckout[code]] } } } });

  it('names sales_mode when the saved result cannot be sold through Managed Payments', async () => {
    await enableManaged();
    const netRefused = refused('MANAGED_NET_PRICE_UNAVAILABLE');
    expect(await post('/api/v1/products', { ...product, ...managed, ...net })).toMatchObject(netRefused);
    const created = await post<{ data: { id: string } }>('/api/v1/products', { ...product, ...managed, price_includes_vat: true, vat_rate: 23 });
    expect(created.status).toBe(201);
    const path = `/api/v1/products/${created.data.data.id}`;
    expect(await patch(path, net)).toMatchObject(netRefused);
    expect(await patch(path, { allow_custom_price: true })).toMatchObject(refused('MANAGED_CUSTOM_PRICE_UNAVAILABLE'));
    expect((await patch(path, { ...managed, price_includes_vat: true, vat_rate: 8, name: slug })).status).toBe(200);
    expect((await patch(path, { sales_mode: 'direct', ...net })).status).toBe(200);
    expect(await patch(path, { sales_mode: 'managed' })).toMatchObject(netRefused);
  });

  it('lets the seller rename, disable and repair a product saved earlier in a bad state', async () => {
    await enableManaged();
    const { data } = await db.from('products').insert({ ...product, ...managed, ...net }).select('id').single().throwOnError();
    const path = `/api/v1/products/${data.id}`;
    expect((await patch(path, { name: slug + ' renamed' })).status).toBe(200);
    expect((await patch(path, { is_active: false })).status).toBe(200);
    expect((await patch(path, { sales_mode: 'direct' })).status).toBe(200);
  });

  it('returns a validation error on create and replacement of a mixed-mode bump', async () => {
    await enableManaged();
    const [main, extra, other] = await Promise.all(slugs.map(async (slug, index) => {
      const { data } = await db.from('products').insert({ ...product, slug, ...(index === 2 ? managed : {}) })
        .select('id').single().throwOnError();
      return data.id;
    }));
    const path = '/api/v1/order-bumps';
    const bump = { main_product_id: main, bump_product_id: other, bump_title: 'Extra' };
    expect((await post(path, bump)).status).toBe(400);
    const created = await post<{ data: { id: string } }>(path, { ...bump, bump_product_id: extra });
    expect(created.status).toBe(201);
    expect((await patch(`${path}/${created.data.data.id}`, { bump_product_id: other })).status).toBe(400);
  });
});
