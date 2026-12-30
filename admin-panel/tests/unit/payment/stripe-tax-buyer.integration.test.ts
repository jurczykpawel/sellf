/** Compare the paid session with the saved buyer on each path to fulfillment. */
import { expect, it } from 'vitest';
import { readBuyerPayload } from '@/lib/webhooks/buyer-payload-storage';
import { db, paidOrder } from './paid-order-fixture';

it.each([
  ['webhook', 'DE', 'DE123456789', 'invalid', 'DE123456789', 'tax_id', 'elements'],
  ['webhook', 'PL', '', undefined, '', 'country', 'custom'],
  ['webhook', 'DE', 'DE123456789', 'valid', 'DE123456789', undefined, 'custom'],
  ['webhook', 'DE', 'DE123456789', 'valid', '', undefined, 'legacy'],
  ['webhook', 'DE', 'DE123456789', 'valid', '', undefined, 'omitted'],
  ['verifyIntent', 'PL', '', undefined, '', 'country', 'elements'],
  ['verify', 'PL', '', undefined, '', 'country', 'elements'],
  ['intent', 'PL', '5260250274', undefined, 'DE123456789', 'both', 'elements'],
  ['verifyIntent', 'DE', 'de 123 456 789', 'valid', '123456789', undefined, 'elements'],
  ['verify', 'DE', 'DE123456789', 'valid', '', 'tax_id', 'elements'],
  ['webhook', 'DE', '', undefined, '', undefined, 'elements'],
  ['webhook', 'DE', 'DE123456789', 'invalid', '', undefined, 'elements'],
] as const)('compares %s buyer %s %s (%s) with DE %s (%s, %s)', async (first, country, nip, vies, vat, expected, variant) => {
  const order = await paidOrder();
  order.session.ui_mode = variant === 'custom' ? 'custom' : 'elements';
  Object.assign(order.session, { tax_id_collection: { enabled: variant !== 'legacy' } });
  order.session.automatic_tax.enabled = true;
  order.session.customer_details.address.country = 'DE';
  order.session.customer_details.tax_ids = vat ? [{ type: 'eu_vat', value: vat }] : [];
  await db.from('payment_transactions').update({ order_details: {
    buyer: { v: 1, country, nip, tax_id_vies: vies, needs_invoice: !!nip, ...(variant === 'omitted' && { stripe_tax_id_used: false }) },
  } }).eq('id', order.id).throwOnError();
  await order[first]();
  expect(await order.webhook()).toBe(200);
  const tx = (await db.from('payment_transactions').select('status, metadata').eq('id', order.id).single().throwOnError()).data;
  expect(tx.status).toBe('completed');
  expect((tx.metadata as Record<string, unknown>).tax_mismatch).toBe(expected);
  const log = await db.from('webhook_logs').select('payload').eq('endpoint_id', order.endpoint).single().throwOnError();
  const payload = await readBuyerPayload(log.data.payload) as { data: { order: Record<string, unknown> } };
  expect(payload.data.order.taxMismatch).toBe(expected);
  await order.checkDelivery();
});

it.each([['PL', 'country'], ['DE', undefined]])('keeps the tax country %s separate from Stripe buyer details', async (country, expected) => {
  const order = await paidOrder();
  order.session.ui_mode = 'elements';
  order.session.automatic_tax.enabled = true;
  order.session.customer_details.address.country = 'DE';
  order.session.customer_details.tax_ids = [];
  await db.from('payment_transactions').update({ order_details: { stripe_tax_country: country } }).eq('id', order.id).throwOnError();
  expect(await order.webhook()).toBe(200);
  const tx = (await db.from('payment_transactions').select('metadata, order_details').eq('id', order.id).single().throwOnError()).data;
  expect(tx.order_details).toMatchObject({ buyer: { country: 'DE', source: 'stripe_metadata' } });
  expect((tx.metadata as Record<string, unknown>).tax_mismatch).toBe(expected);
});

it('compares the country the buyer chose in the checkout, not the one saved for tax', async () => {
  const order = await paidOrder();
  order.session.ui_mode = 'elements';
  order.session.automatic_tax.enabled = true;
  order.session.customer_details.address.country = 'DE';
  order.session.customer_details.tax_ids = [];
  await db.from('payment_transactions').update({ order_details: {
    buyer: { v: 1, source: 'checkout', country: 'DE', needs_invoice: false }, stripe_tax_country: 'PL',
  } }).eq('id', order.id).throwOnError();
  expect(await order.webhook()).toBe(200);
  const tx = (await db.from('payment_transactions').select('metadata').eq('id', order.id).single().throwOnError()).data;
  expect((tx.metadata as Record<string, unknown>).tax_mismatch).toBeUndefined();
});
