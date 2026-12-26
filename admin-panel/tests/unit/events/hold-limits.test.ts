/** Seat holds per address and network, through the same service RPC checkout uses. */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
let product: string;
async function checked<T>(r: { data: T; error: unknown }): Promise<NonNullable<T>> {
  if (r.error) throw r.error; return r.data!;
}
/** A session of its own for each test: hold limits are per session. */
async function newSession(): Promise<string> {
  const session = (await checked(await db.from('product_sessions').insert({ product_id: product, starts_at: '2099-06-01T12:00:00Z', title: 'Edition' }).select('id').single())).id;
  await checked(await db.from('product_price_tiers').insert({ session_id: session, price: 50, sort: 0 }).select('id'));
  return session;
}
const address = () => `holds-${crypto.randomUUID()}@example.com`;
function hold(session: string, email: string, ip: string) {
  return db.rpc('place_order', {
    p_order: { product_id: product, currency: 'PLN', customer_email: email,
      session_id: `cs_test_${crypto.randomUUID().replaceAll('-', '')}`, metadata: { event_ip: ip } },
    p_lines: [{ product_id: product, item_type: 'main_product', quantity: 1, unit_price: 50, total_price: 50,
      discounted_total: 50, currency: 'PLN', product_name: 'Workshop', session_id: session }],
  });
}
const allowed = async (session: string, email: string, ip: string) =>
  checked(await db.rpc('event_hold_limits', { p_session_id: session, p_email: email, p_ip: ip }));

beforeAll(async () => {
  product = (await checked(await db.from('products').insert({ name: 'Holds', slug: `holds-${crypto.randomUUID()}`, price: 50, currency: 'PLN', event_mode: true }).select('id').single())).id;
});
afterAll(async () => {
  if (!product) return;
  await db.from('payment_transactions').delete().eq('product_id', product);
  await db.from('product_sessions').delete().eq('product_id', product);
  await db.from('products').delete().eq('id', product);
});

describe('seat holds per address and network', () => {
  it('lets the buyer reserve from another network after a stranger held three seats on their address', async () => {
    const session = await newSession(), email = address();
    for (let i = 0; i < 3; i++) await checked(await hold(session, email, 'stranger'));
    expect((await hold(session, email.toUpperCase(), 'stranger')).error?.message).toBe('event_hold_limit');
    expect(await allowed(session, email, 'buyer')).toBe(true);
    await checked(await hold(session, email, 'buyer'));
  });
  it('keeps five holds per network whatever the address', async () => {
    const session = await newSession();
    for (let i = 0; i < 5; i++) await checked(await hold(session, address(), 'shared'));
    expect((await hold(session, address(), 'shared')).error?.message).toBe('event_hold_limit');
    expect(await allowed(session, address(), 'elsewhere')).toBe(true);
  });
  it('stops at ten holds on one address across networks, also under parallel orders', async () => {
    const session = await newSession(), email = address();
    const results = await Promise.all(Array.from({ length: 16 }, (_, i) => hold(session, email, `net-${i}`)));
    expect(results.filter(r => !r.error)).toHaveLength(10);
    expect(results.filter(r => r.error?.message === 'event_hold_limit')).toHaveLength(6);
  });
  it('keeps three holds on one address and network under parallel orders', async () => {
    const session = await newSession(), email = address();
    const results = await Promise.all(Array.from({ length: 8 }, () => hold(session, email, 'one')));
    expect(results.filter(r => !r.error)).toHaveLength(3);
  });
});
