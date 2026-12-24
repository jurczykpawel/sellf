/** Guests may open 30 "pay what you want" subscriptions an hour from one network. */
import { address, checkout, cleanup, fake, plan, signedInAccount } from './shop';
import { network, openCheckout, visitor } from '../../helpers/shop-checkout';
import { stripe } from '../subscription-terms/shop';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => { vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true'); });
afterAll(async () => { vi.unstubAllEnvs(); await cleanup(); });

describe('C: unpaid guest subscriptions', () => {
  it('the 31st in an hour is refused before anything exists in Stripe', async () => {
    const product = await plan({ allow_custom_price: true, custom_price_min: 5 });
    const customers = vi.spyOn(stripe.customers, 'create');
    const ip = network();
    const send = async (amount: number) => {
      visitor.ip = ip;
      return openCheckout({ productId: product.id, email: address(), customAmount: amount });
    };
    // A wrong amount takes no slot.
    expect((await send(1)).status).toBe(400);
    for (let i = 0; i < 30; i++) expect((await send(20 + i)).status).toBe(200);
    const [subscriptions, stripeCustomers] = [fake.created.length, customers.mock.calls.length];
    const refused = await send(20);
    expect(refused).toMatchObject({ status: 429, body: { error: 'Too many payment attempts. Please try again later.' } });
    expect([fake.created.length, customers.mock.calls.length]).toEqual([subscriptions, stripeCustomers]);

    // The same network still serves a fixed-price subscription; a signed-in buyer has no such limit.
    const fixed = await plan();
    visitor.ip = ip;
    expect((await openCheckout({ productId: fixed.id, email: address() })).status).toBe(200);
    const buyer = await signedInAccount();
    for (let i = 0; i < 31; i++) await checkout(product, { buyer, amount: 20 });
  });
});
