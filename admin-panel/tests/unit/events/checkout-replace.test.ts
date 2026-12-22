/** Changing the quantity of an event order that already holds seats (checkout pre-check + placement). */
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resolveEventCheckout } from '@/lib/events/checkout';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
let product: string; let session: string;
async function checked<T>(r: { data: T; error: unknown }): Promise<NonNullable<T>> {
  if (r.error) throw r.error; return r.data!;
}
const checkoutId = () => `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
async function place(quantity: number, checkout = checkoutId(), email = `${crypto.randomUUID()}@example.com`, price = 47) {
  return db.rpc('place_order', {
    p_order: { product_id: product, currency: 'PLN', customer_email: email, session_id: checkout, metadata: { event_ip: crypto.randomUUID() } },
    p_lines: [{ product_id: product, item_type: 'main_product', quantity, unit_price: price,
      total_price: price * quantity, discounted_total: price * quantity, currency: 'PLN', product_name: 'Workshop', session_id: session }],
  });
}
/** What the route does with the buyer's previous session before placing the new order. */
async function abandon(checkout: string) {
  await checked(await db.from('payment_transactions').update({ status: 'abandoned' }).eq('session_id', checkout).eq('status', 'pending'));
}
const resolve = (quantity: number, replacing: string | null) => resolveEventCheckout(db, {
  productId: product, sessionId: session, email: 'buyer@example.com', ip: '203.0.113.7', quantity, replacing,
});
const heldSeats = async () => (await checked(await db.from('seat_reservations').select('quantity').eq('session_id', session).eq('status', 'held')))
  .reduce((sum, row) => sum + row.quantity, 0);

beforeAll(async () => {
  product = (await checked(await db.from('products').insert({ name: 'Workshop', slug: `event-${crypto.randomUUID()}`, price: 67, currency: 'PLN', event_mode: true }).select('id').single())).id;
  session = (await checked(await db.from('product_sessions').insert({ product_id: product, starts_at: '2099-06-01T12:00:00Z', capacity: 3, title: 'June' }).select('id').single())).id;
  await checked(await db.from('product_price_tiers').insert([
    { session_id: session, label: 'Early', price: 47, seats: 2, sort: 0 },
    { session_id: session, label: 'Regular', price: 67, sort: 1 },
  ]));
});
afterEach(async () => { await checked(await db.from('payment_transactions').delete().eq('product_id', product)); });
afterAll(async () => {
  if (product) { await db.from('product_sessions').delete().eq('product_id', product); await db.from('products').delete().eq('id', product); }
});

describe('event quantity change on an open checkout', () => {
  it('lets the buyer take every free seat of the tier when part of it is their own hold', async () => {
    const own = checkoutId();
    await checked(await place(1, own, 'buyer@example.com'));
    expect(await resolve(2, own)).toEqual({ success: true, price: 47, sessionId: session });
    await abandon(own);
    expect((await place(2, checkoutId(), 'buyer@example.com')).error).toBeNull();
  });
  it('keeps the tier price when the buyer lowers a hold that took the last early seats', async () => {
    const own = checkoutId();
    await checked(await place(2, own, 'buyer@example.com'));
    expect(await resolve(1, own)).toMatchObject({ success: true, price: 47 });
  });
  it('still counts the hold for anyone else and refuses seats beyond the tier', async () => {
    const own = checkoutId();
    await checked(await place(1, own, 'buyer@example.com'));
    expect(await resolve(2, null)).toEqual({ success: false, status: 409, error: 'sold_out' });
    expect(await resolve(2, checkoutId())).toEqual({ success: false, status: 409, error: 'sold_out' });
    await checked(await place(1));
    expect(await resolve(2, own)).toEqual({ success: false, status: 409, error: 'sold_out' });
  });
  it('never holds more than the capacity when the replacement races other buyers', async () => {
    const own = checkoutId();
    await checked(await place(1, own, 'buyer@example.com'));
    expect(await resolve(3, own)).toMatchObject({ success: false });
    const results = await Promise.all([
      (async () => { await abandon(own); return place(2, checkoutId(), 'buyer@example.com'); })(),
      ...Array.from({ length: 6 }, () => place(1)),
    ]);
    expect(results.some(r => !r.error)).toBe(true);
    expect(results.every(r => !r.error || ['sold_out', 'event_price_changed'].includes(r.error.message))).toBe(true);
    expect(await heldSeats()).toBeLessThanOrEqual(3);
    const early = (await checked(await db.from('seat_reservations').select('quantity,tier:product_price_tiers(label)').eq('session_id', session).eq('status', 'held')))
      .filter(row => (row.tier as unknown as { label: string }).label === 'Early').reduce((sum, row) => sum + row.quantity, 0);
    expect(early).toBeLessThanOrEqual(2);
  });
});
