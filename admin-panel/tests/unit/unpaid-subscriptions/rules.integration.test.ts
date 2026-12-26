/** An unpaid guest subscription leaves nothing behind; subscription.created means the subscription works. */
import { accounts, checkout, cleanup, db, plan, rows, sent, signedInAccount, type Plan } from './shop';
import { afterAll, describe, expect, it } from 'vitest';

afterAll(cleanup);
const pwyw = () => plan({ allow_custom_price: true, custom_price_min: 5 });

async function nothing(product: Plan, sub: Awaited<ReturnType<typeof checkout>>) {
  expect(accounts(sub.email)).toBe(0);
  expect(await rows(sub.id)).toBe(0);
  expect(await sent(product)).toEqual([]);
}

describe('A: a subscription that never started', () => {
  it.each(['incomplete', 'incomplete_expired'])('created (%s)', async status => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    expect(await sub.created(status)).toMatchObject({ processed: true });
    await nothing(product, sub);
  });

  it('updated (metadata change right after checkout)', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    expect(await sub.updated()).toMatchObject({ processed: true });
    await nothing(product, sub);
  });

  it('updated to incomplete_expired also removes the checkout fields', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    expect((await db.from('subscription_checkout_fields').insert({ reference: sub.fieldsReference, stripe_object_id: sub.id, product_id: product.id, custom_field_values: { a: 'b' } })).error).toBeNull();
    sub.state.status = 'incomplete_expired';
    expect(await sub.updated('incomplete')).toMatchObject({ processed: true });
    await nothing(product, sub);
    expect((await db.from('subscription_checkout_fields').select('reference').eq('product_id', product.id)).data).toEqual([]);
  });

  it('invoice.payment_failed (card without funds)', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    expect(await sub.failed()).toMatchObject({ processed: true });
    await nothing(product, sub);
  });

  it('deleted: cancelled before any payment', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    expect(await sub.deleted()).toMatchObject({ processed: true });
    expect(await sub.updated('incomplete')).toMatchObject({ processed: true });
    await nothing(product, sub);
  });

  it('a second card that works creates the account, access and one event', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    await sub.failed();
    sub.state.status = 'active';
    expect(await sub.updated('incomplete')).toMatchObject({ processed: true });
    expect(await sub.paid()).toMatchObject({ processed: true });
    expect([accounts(sub.email), await rows(sub.id)]).toEqual([1, 1]);
    expect((await sent(product)).filter(e => e.event === 'subscription.created')).toEqual([{ event: 'subscription.created', status: 'active' }]);
  });

  it('a paid subscription whose first events were lost is cancelled as before', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    sub.state.status = 'active';
    await sub.paid();
    await db.from('subscriptions').delete().eq('stripe_subscription_id', sub.id);
    expect(await sub.deleted()).toMatchObject({ processed: true });
    expect(await rows(sub.id)).toBe(1);
    expect((await sent(product)).map(e => e.event)).toEqual(['subscription.canceled']);
  });

  it('a cancelled trial is handled as before', async () => {
    const product = await plan({ trial_days: 7 });
    const sub = await checkout(product);
    expect(await sub.deleted()).toMatchObject({ processed: true });
    expect([accounts(sub.email), await rows(sub.id)]).toEqual([1, 1]);
    expect((await sent(product)).map(e => e.event)).toEqual(['subscription.canceled']);
  });

  it('a signed-in buyer keeps the incomplete row, without subscription.created', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { buyer: await signedInAccount(), amount: 20 });
    expect(await sub.created()).toMatchObject({ processed: true });
    expect(await rows(sub.id)).toBe(1);
    expect(await sent(product)).toEqual([]);
  });
});

describe('B: subscription.created once, when the subscription starts working', () => {
  it('a trial is announced at once', async () => {
    const product = await plan({ trial_days: 7 });
    const sub = await checkout(product);
    await sub.created('trialing');
    expect(await sent(product)).toEqual([{ event: 'subscription.created', status: 'trialing' }]);
  });

  it('activation is announced before subscription.updated, once for repeats and parallel events', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    sub.state.status = 'active';
    await sub.updated('incomplete');
    expect((await sent(product)).map(e => e.event)).toEqual(['subscription.created', 'subscription.updated']);
    await Promise.all([sub.created(), sub.created(), sub.updated('incomplete')]);
    expect((await sent(product)).filter(e => e.event === 'subscription.created')).toHaveLength(1);
  });

  it('a recovered renewal sends only subscription.updated', async () => {
    const product = await pwyw();
    const sub = await checkout(product, { amount: 20 });
    sub.state.status = 'active';
    await sub.paid();
    expect(await sub.updated('past_due')).toMatchObject({ processed: true });
    expect((await sent(product)).map(e => e.event)).toEqual(['subscription.updated']);
  });
});

describe('a chosen amount paid through Checkout', () => {
  const paidRows = async (productId: string) => (await db.from('payment_transactions').select('amount, status').eq('product_id', productId)).data;

  it('gives access and records the amount the buyer chose', async () => {
    const product = await plan({ allow_custom_price: true, custom_price_min: 19 });
    const buyer = await signedInAccount();
    const sub = await checkout(product, { buyer, amount: 30 });
    expect(await sub.created('active')).toMatchObject({ processed: true });
    sub.state.status = 'active';
    expect(await sub.paid()).toMatchObject({ processed: true });
    expect(await paidRows(product.id)).toEqual([{ amount: 3000, status: 'completed' }]);
    expect((await db.from('user_product_access').select('id').eq('product_id', product.id).eq('user_id', buyer.id)).data).toHaveLength(1);
  });

  it('refuses an amount below the product minimum', async () => {
    const product = await plan({ allow_custom_price: true, custom_price_min: 19 });
    const sub = await checkout(product, { buyer: await signedInAccount(), amount: 30 });
    await db.from('products').update({ custom_price_min: 40 }).eq('id', product.id);
    expect(await sub.created('active')).toMatchObject({ processed: false, message: expect.stringContaining('below minimum') });
    expect(await rows(sub.id)).toBe(0);
  });
});
