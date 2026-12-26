/** One Stripe Price per product, one trial per product and buyer, and an amount Stripe can charge. */
import { account, cleanup, db, earlier, fake, firstEvent, hasAccess, open, sessionTrial, stripe, subscriptionProduct } from './shop';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CheckoutService } from '@/lib/services/checkout';
import { getOrCreateStripePriceForProduct } from '@/lib/stripe/product-price';
import { ensureStripeProduct } from '@/lib/stripe/ensure-product';

afterAll(cleanup);
beforeEach(() => { fake.retrieveError = null; });
const email = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}@example.com`;
const stored = async (id: string) => (await db.from('products').select('*').eq('id', id).single()).data!;
const priceOfLastSession = () => fake.prices.get(fake.sessions.at(-1)!.params.line_items[0].price)!;

describe('one Stripe Price per product', () => {
  it('two checkouts opened together both end with the stored price', async () => {
    const product = await subscriptionProduct();
    const [first, second] = await Promise.all([1, 2].map(() => getOrCreateStripePriceForProduct(stripe, product)));
    expect(first).toBe(second);
    expect((await stored(product.id)).stripe_price_id).toBe(first);
  });

  it('a Stripe error other than a missing price stops the checkout and keeps the stored price', async () => {
    const product = await subscriptionProduct();
    const id = await getOrCreateStripePriceForProduct(stripe, product);
    fake.retrieveError = Object.assign(new Error('rate limited'), { code: 'rate_limit' });
    await expect(getOrCreateStripePriceForProduct(stripe, await stored(product.id))).rejects.toThrow('rate limited');
    expect((await stored(product.id)).stripe_price_id).toBe(id);
  });

  it('a missing price is replaced', async () => {
    const product = await subscriptionProduct({ stripe_price_id: 'price_gone' });
    expect(await getOrCreateStripePriceForProduct(stripe, product)).not.toBe('price_gone');
  });

  it('a buyer whose checkout was open before a price change gets access for the price shown', async () => {
    const product = await subscriptionProduct();
    const { email: buyer } = await account();
    expect((await open({ productId: product.id, email: buyer })).status).toBe(200);
    const shown = priceOfLastSession();
    await db.from('products').update({ recurring_price: 59, price: 59 }).eq('id', product.id);
    await open({ productId: product.id, email: email('later') });
    expect(await firstEvent(product.id, shown, buyer)).toMatchObject({ processed: true });
    expect(hasAccess(buyer, product.id)).toBe(true);
  });

  it('a price of another product is refused', async () => {
    const [product, other] = [await subscriptionProduct(), await subscriptionProduct()];
    await open({ productId: other.id, email: email('other') });
    const foreign = priceOfLastSession();
    await open({ productId: product.id, email: email('own') });
    expect((await firstEvent(product.id, foreign, email('refused'))).processed).toBe(false);
  });
});

describe('one trial per product and buyer', () => {
  it('a new buyer gets the trial and the reply says how long', async () => {
    const product = await subscriptionProduct({ trial_days: 14 });
    const opened = await open({ productId: product.id, email: email('new') });
    expect([opened.body.trialDays, sessionTrial()]).toEqual([14, 14]);
  });

  it('a buyer who had a trial under the same address pays today', async () => {
    const product = await subscriptionProduct({ trial_days: 14 });
    const buyer = await account();
    await earlier(product.id, { user_id: buyer.id });
    const opened = await open({ productId: product.id, email: buyer.email.toUpperCase() });
    expect([opened.body.trialDays, sessionTrial()]).toEqual([null, undefined]);
  });

  it('a trial of one product leaves the trial of another', async () => {
    const [a, b] = [await subscriptionProduct({ trial_days: 14 }), await subscriptionProduct({ trial_days: 7 })];
    const buyer = await account();
    await earlier(a.id, { user_id: buyer.id });
    expect((await open({ productId: b.id, email: buyer.email })).body.trialDays).toBe(7);
  });

  it('an abandoned unpaid attempt does not count', async () => {
    const product = await subscriptionProduct({ trial_days: 14 });
    const buyer = await account();
    await earlier(product.id, { user_id: buyer.id, status: 'incomplete_expired' });
    await earlier(product.id, { user_id: buyer.id, status: 'canceled', trial_end: null });
    expect((await open({ productId: product.id, email: buyer.email })).body.trialDays).toBe(14);
  });

  it('the checkout service follows the same rule', async () => {
    const product = await subscriptionProduct({ trial_days: 14 });
    const buyer = await account();
    await earlier(product.id, { user_id: buyer.id });
    const service = new CheckoutService();
    await service.initialize();
    const create = (address: string) => service.createStripeSession({ product, email: address, returnUrl: `${process.env.SITE_URL}/done` });
    expect([(await create(email('service'))).trialDays, sessionTrial()]).toEqual([14, 14]);
    expect([(await create(buyer.email)).trialDays, sessionTrial()]).toEqual([null, undefined]);
  });

  it('a returning guest who types the address at payment is told before confirming', async () => {
    const product = await subscriptionProduct({ trial_days: 14 });
    const buyer = await account();
    await earlier(product.id, { user_id: buyer.id });
    const { pay } = await import('../../helpers/shop-checkout');
    const opened = await open({ productId: product.id });
    const refused = await pay(opened, product.id, buyer.email);
    expect([refused.status, refused.body.code]).toEqual([409, 'trial_used']);
    expect((await pay(opened, product.id, email('honest'))).status).toBe(200);
  });
});

describe('a pay-what-you-want subscription', () => {
  const pwyw = () => subscriptionProduct({ allow_custom_price: true, custom_price_min: 0.5, trial_days: 14 });

  const amountOfLastSession = () => fake.sessions.at(-1)!.params.line_items[0].price_data.unit_amount;

  it('charges at least what Stripe can charge, checked before the session exists', async () => {
    const product = await pwyw();
    const before = fake.sessions.length;
    const low = await open({ productId: product.id, email: email('low'), customAmount: 1 });
    expect([low.status, low.body.code, fake.sessions.length]).toEqual([400, 'AMOUNT_BELOW_MINIMUM', before]);
    expect((await open({ productId: product.id, email: email('ok'), customAmount: 2 })).status).toBe(200);
    expect(amountOfLastSession()).toBe(200);
  });

  it('gives a guest without an address a session, without a trial', async () => {
    const product = await pwyw();
    const opened = await open({ productId: product.id, customAmount: 30 });
    expect([opened.status, opened.body.trialDays, amountOfLastSession(), sessionTrial()]).toEqual([200, null, 3000, undefined]);
    expect(opened.body.clientSecret).toMatch(/^cs_/);
  });

  it('keeps one Stripe product when two first checkouts run together', async () => {
    const product = await pwyw();
    const [first, second] = await Promise.all([1, 2].map(() => ensureStripeProduct({ stripe, dataClient: db, product })));
    expect(first).toBe(second);
    expect((await stored(product.id)).stripe_product_id).toBe(first);
  });

  it('has no trial also when the request names no amount', async () => {
    const product = await pwyw();
    const opened = await open({ productId: product.id, email: email('noamount') });
    expect([opened.status, sessionTrial()]).toEqual([200, undefined]);
  });
});
