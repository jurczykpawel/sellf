/** Order notes never change the order; the import audit names who added the items. */
import { call, cleanup, db, makeAdmin, makeKey, makeOrder, makeProduct, sql, tag } from './shop';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PATCH as patchPayment } from '@/app/api/v1/payments/[id]/route';
import { POST as createBatch } from '@/app/api/v1/imports/route';
import { POST as postItems } from '@/app/api/v1/imports/[id]/items/route';
import { POST as startCheckout } from '@/app/api/create-payment-intent/route';

const stripeSession = vi.hoisted(() => ({ id: '' }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({
  taxRates: { list: async () => ({ data: [] }), create: async () => ({ id: 'txr_scopes' }) }, checkout: { sessions: { create: async () => ({
  id: stripeSession.id, client_secret: `${stripeSession.id}_secret_x`, livemode: false, expires_at: Math.floor(Date.now() / 1000) + 3600 }) } } }) }));

let admin: Awaited<ReturnType<typeof makeAdmin>>;
let writer: { key: string; id: string };
let product: string;
beforeAll(async () => {
  admin = await makeAdmin();
  writer = await makeKey(admin.adminId, ['payments:write']);
  product = (await makeProduct()).id;
});

const stored = async (id: string) => (await (await db()).from('payment_transactions').select('metadata').eq('id', id).single()).data!.metadata as Record<string, unknown>;
const note = (id: string, metadata: Record<string, unknown>) => call(patchPayment, writer.key, { method: 'PATCH', id, body: { metadata } });

describe('order notes', () => {
  it('are merged, the rest stays', async () => {
    const order = await makeOrder(product, { metadata: { locale: 'pl' } });
    expect((await note(order.id, { license: { key: 'abc' } })).status).toBe(200);
    expect(await stored(order.id)).toEqual({ locale: 'pl', license: { key: 'abc' } });
  });
  it.each(['bump_product_ids_full', 'access_on_placement', 'coupon_id', 'coupon_not_redeemed', 'event_ip', 'locale', 'oversold',
    'reconciliation_reason', 'checkout_holds', 'dispute_status', 'has_coupon', 'needs_invoice', 'user_id', '_anything', 'sf_anything', 'sellf_anything'])(
    'refuse the key the shop uses: %s', async name => {
      const order = await makeOrder(product, { metadata: { kept: 1 } });
      const response = await note(order.id, { free: 'x', [name]: ['x'] });
      expect(response.status).toBe(400);
      expect(response.body.error.message).toContain(name);
      expect(await stored(order.id)).toEqual({ kept: 1 });
    });
  it('two writes at once both stay', async () => {
    const order = await makeOrder(product);
    for (let round = 0; round < 5; round++) await Promise.all([note(order.id, { [`a${round}`]: 1 }), note(order.id, { [`b${round}`]: 1 })]);
    expect(Object.keys(await stored(order.id))).toHaveLength(10);
  });
  it('stop at 32 KB; an order already larger takes a change that does not grow it', async () => {
    const order = await makeOrder(product);
    expect((await note(order.id, { big: 'x'.repeat(33_000) })).status).toBe(400);
    expect(await stored(order.id)).toEqual({});
    const large = await makeOrder(product, { metadata: { big: 'x'.repeat(40_000) } });
    expect((await note(large.id, { big: 'y'.repeat(40_000) })).status).toBe(200);
    expect((await note(large.id, { more: 1 })).status).toBe(400);
  });
  it('are written to the audit log with the key and the names, without values', async () => {
    const order = await makeOrder(product);
    await note(order.id, { invoice_note: 'private value' });
    const rows = sql(`SELECT performed_by || ' ' || new_values::text FROM public.audit_log WHERE new_values->>'payment_id' = '${order.id}';`);
    expect(rows).toContain(admin.userId);
    expect(rows).toContain(writer.id);
    expect(rows).toContain('invoice_note');
    expect(rows).not.toContain('private value');
  });
  it('an unknown order answers 404', async () => {
    expect((await note('00000000-0000-4000-8000-000000000000', { a: 1 })).status).toBe(404);
  });
  it('cover every metadata key of an order placed by the checkout route', async () => {
    const { reservedMetadataKeys } = await import('@/lib/orders/reserved-metadata');
    stripeSession.id = `cs_test_${tag()}`;
    const response = await call(startCheckout, null, { method: 'POST', body: { productId: product, email: `checkout-${tag()}@example.com`, termsAccepted: true } });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const client = await db();
    cleanup(async () => { await client.from('payment_transactions').delete().eq('session_id', stripeSession.id); });
    const order = await client.from('payment_transactions').select('metadata').eq('session_id', stripeSession.id).single();
    const written = Object.keys(order.data!.metadata as Record<string, unknown>);
    expect(written).toEqual(expect.arrayContaining(['locale', 'bump_product_ids_full', 'checkout_holds', 'sellf_instance']));
    expect(reservedMetadataKeys(order.data!.metadata as Record<string, unknown>)).toEqual(written);
  });
  it('cover every metadata key the database reads from orders', async () => {
    const { reservedMetadataKeys } = await import('@/lib/orders/reserved-metadata');
    const snapshot = (await import('node:fs')).readFileSync('../supabase/schema.snapshot.sql', 'utf8');
    const read = [...new Set([...snapshot.matchAll(/\bmetadata'?\)?\s*(?:->>?|\?)\s*'([^']+)'/g)].map(match => match[1]))];
    expect(read.length).toBeGreaterThan(8);
    expect(reservedMetadataKeys(Object.fromEntries(read.map(name => [name, 1])))).toEqual(read);
  });
});

describe('import audit', () => {
  it('names the administrator and the key that added the items, not the batch creator', async () => {
    const other = await makeAdmin();
    const opener = await makeKey(admin.adminId, ['imports:write']);
    const adder = await makeKey(other.adminId, ['imports:write']);
    const batch = (await call(createBatch, opener.key, { method: 'POST', body: { source_system: `scopes${tag()}` } })).body.data.id;
    const added = await call(postItems, adder.key, { method: 'POST', id: batch, body: { items: [{ kind: 'customer', ref: 'c1', email: `audit-${tag()}@example.com` }] } });
    expect(added.status).toBe(200);
    expect(sql(`SELECT performed_by || ' ' || (new_values->>'api_key_id') FROM public.audit_log
      WHERE new_values->>'action' = 'import_batch_items' AND new_values->>'batch_id' = '${batch}';`)).toBe(`${other.userId} ${adder.id}`);
  });
});

