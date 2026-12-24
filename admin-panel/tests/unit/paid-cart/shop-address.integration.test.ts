/** An order goes to the address the shop saved, not to the receipt address the buyer can rewrite at Stripe. */
import { describe, expect, it, vi } from 'vitest';
import { db, mail } from '../../helpers/shop-checkout';
import { item, sql } from './shop';

const intent = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({
  checkout: { sessions: { list: async () => ({ data: [] }) } }, paymentIntents: { retrieve: async () => intent.current },
}) }));
vi.mock('@/lib/services/fulfill-paid-order', () => ({ fulfillStripeOrder: async () => undefined }));

async function paid(metadataEmail: string | null, receipt: string) {
  const course = await item(), id = `pi_${crypto.randomUUID().replaceAll('-', '')}`;
  return intent.current = { id, status: 'succeeded', amount: 10000, currency: 'pln', receipt_email: receipt, created: 0,
    metadata: { product_id: course.id, ...(metadataEmail === null ? {} : { email: metadataEmail }) } };
}
const addressOf = (id: string) => sql(`SELECT customer_email FROM public.payment_transactions WHERE session_id='${id}';`);

describe('order address', () => {
  it('records the guest order for the address the shop saved', async () => {
    const shop = mail('shop'), other = mail('rewritten'), pi = await paid(shop, other);
    const { handlePaymentIntentSucceeded } = await import('@/app/api/webhooks/stripe/onetime-handlers');
    expect((await handlePaymentIntentSucceeded(pi as never, db as never)).processed).toBe(true);
    expect(addressOf(pi.id)).toBe(shop);
  });

  it('gives the order back to the buyer of the saved address only', async () => {
    const shop = mail('shop'), other = mail('rewritten'), pi = await paid(shop, other);
    const { verifyPaymentIntent } = await import('@/lib/payment/verify-payment');
    expect((await verifyPaymentIntent(pi.id, { id: crypto.randomUUID(), email: other } as never)).error_code).toBe('ACCOUNT_MISMATCH');
    expect(await verifyPaymentIntent(pi.id)).not.toHaveProperty('error_code');
    expect(addressOf(pi.id)).toBe(shop);
  });

  it('uses the receipt address when the shop saved none', async () => {
    const typed = mail('typed'), pi = await paid('', typed);
    const { handlePaymentIntentSucceeded } = await import('@/app/api/webhooks/stripe/onetime-handlers');
    await handlePaymentIntentSucceeded(pi as never, db as never);
    expect(addressOf(pi.id)).toBe(typed);
  });
});
