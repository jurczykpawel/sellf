/** Unpaid event seats are limited per e-mail and per network by their number, not by the number of orders. */
import './mocks';
import { describe, expect, it } from 'vitest';
import { db, mail, network, openCheckout, orderOf, product, run, transfer, visitor } from '../../helpers/shop-checkout';

async function event(maxQuantity: number) {
  const course = await product({ event_mode: true, checkout_profile: maxQuantity > 1 ? { v: 1, modules: [{ id: 'quantity', min: 1, max: maxQuantity, mode: 'checkout' }] } : null });
  const session = (await db.from('product_sessions').insert({ product_id: course.id, starts_at: new Date(Date.now() + 30 * 86400_000).toISOString(), capacity: 500 }).select().single()).data!;
  await db.from('product_price_tiers').insert({ session_id: session.id, price: 100, sort: 0 }).throwOnError();
  return (quantity: number, email = mail('seat'), extra: Record<string, unknown> = {}) => openCheckout({ productId: course.id, sessionId: session.id, email, quantity, ...extra });
}

describe('unpaid seats', () => {
  it('lets a company take the largest order once per network (F-d2f333ed01)', async () => {
    const order = await event(20);
    visitor.ip = network();
    expect((await order(20)).status).toBe(200);
    expect(await order(20)).toMatchObject({ status: 429, body: { error: 'event_hold_limit' } });
    visitor.ip = network();
    expect((await order(20)).status).toBe(200);
  });

  it('leaves an address free on another network after a stranger held the largest order on it', async () => {
    const order = await event(20), email = mail('one');
    visitor.ip = network();
    expect((await order(20, email)).status).toBe(200);
    visitor.ip = network();
    expect((await order(1, email)).status).toBe(200);
  });

  it('keeps five buyers of one office, one seat each', async () => {
    const order = await event(1);
    visitor.ip = network();
    for (let i = 0; i < 5; i++) expect((await order(1)).status).toBe(200);
  });

  it('treats requests without a network address as one network (FA-eed13bda)', async () => {
    const course = await product({ event_mode: true });
    const session = (await db.from('product_sessions').insert({ product_id: course.id, starts_at: new Date(Date.now() + 86400_000).toISOString(), capacity: 500 }).select().single()).data!;
    const tier = (await db.from('product_price_tiers').insert({ session_id: session.id, price: 100, sort: 0 }).select().single()).data!;
    const place = () => db.rpc('place_order', { p_order: { product_id: course.id, currency: 'PLN', customer_email: mail('null'), session_id: `cs_test_${crypto.randomUUID().replaceAll('-', '')}` },
      p_lines: [{ product_id: course.id, item_type: 'main_product', quantity: 3, unit_price: 100, total_price: 300, discounted_total: 300, currency: 'PLN', product_name: 'x', session_id: session.id, tier_id: tier.id }] });
    expect((await place()).error).toBeNull();
    expect((await place()).error?.message).toContain('event_hold_limit');
  });

  it('counts an IPv6 /64 as one network (KO-25dc1843)', async () => {
    const order = await event(1);
    const prefix = `2001:db8:${Math.floor(Math.random() * 65000).toString(16)}:${Math.floor(Math.random() * 65000).toString(16)}`;
    for (let i = 1; i <= 5; i++) { visitor.ip = `${prefix}::${i}`; expect((await order(1)).status).toBe(200); }
    visitor.ip = `${prefix}::99`;
    expect((await order(1)).status).toBe(429);
  });

  it('frees the replaced order for its own buyer and stores the network', async () => {
    const course = await product({ event_mode: true, checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 20, mode: 'checkout' }] } });
    const session = (await db.from('product_sessions').insert({ product_id: course.id, starts_at: new Date(Date.now() + 86400_000).toISOString(), capacity: 500 }).select().single()).data!;
    await db.from('product_price_tiers').insert({ session_id: session.id, price: 100, sort: 0 }).throwOnError();
    visitor.ip = '2001:db8:aaaa:bbbb::5';
    const base = { productId: course.id, sessionId: session.id, email: mail('replace') };
    const first = await openCheckout({ ...base, quantity: 20 });
    expect((await orderOf(first.body.checkoutSessionId)).metadata.event_ip).toBe('2001:db8:aaaa:bbbb::/64');
    expect((await openCheckout({ ...base, quantity: 19, clientSecret: first.body.clientSecret, bindingToken: first.body.bindingToken })).status).toBe(200);
  });

  it('opens a new checkout for a buyer who reloads the largest order', async () => {
    const order = await event(20), email = mail('again');
    visitor.ip = network();
    const first = await order(20, email);
    expect((await order(20, email, { clientSecret: first.body.clientSecret, bindingToken: first.body.bindingToken })).status).toBe(200);
  });

  it('limits the seats one network holds in unpaid transfer orders (F-608f148966)', async () => {
    const config = (await db.from('bank_transfer_config').select('*').single()).data!;
    await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: `P3B ${run}`,
      bank_account_number: 'PL61109010140000071219812874', bank_transfer_max_unpaid_per_email: 100 }).eq('id', config.id).throwOnError();
    try {
      const course = await product({ event_mode: true, checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }, { id: 'quantity', min: 1, max: 20, mode: 'checkout' }] } });
      const session = (await db.from('product_sessions').insert({ product_id: course.id, starts_at: new Date(Date.now() + 30 * 86400_000).toISOString(), capacity: 500 }).select().single()).data!;
      await db.from('product_price_tiers').insert({ session_id: session.id, price: 100, sort: 0 }).throwOnError();
      const order = (email: string) => transfer({ productId: course.id, sessionId: session.id, email,
        moduleValues: { buyer: { type: 'person', first_name: 'Ann', last_name: 'Buyer', email }, quantity: 20 } });
      visitor.ip = network();
      expect((await order(mail('transfer'))).status).toBe(200);
      expect((await order(mail('transfer'))).status).toBe(429);
    } finally {
      await db.from('bank_transfer_config').update(config).eq('id', config.id).throwOnError();
    }
  });
});
