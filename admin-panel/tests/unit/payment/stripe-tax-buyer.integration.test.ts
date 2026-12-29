/** Compare the paid session with the saved buyer on each path to fulfillment. */
import { expect, it } from 'vitest';
import { readBuyerPayload } from '@/lib/webhooks/buyer-payload-storage';
import { db, paidOrder } from './paid-order-fixture';

it.each([
  ['webhook', 'DE', 'DE123456789', 'invalid', 'DE123456789', 'tax_id'],
  ['verify', 'PL', '', undefined, '', 'country'],
  ['intent', 'PL', '5260250274', undefined, 'DE123456789', 'both'],
  ['verifyIntent', 'DE', 'de 123 456 789', 'valid', '123456789', undefined],
  ['verify', 'DE', 'DE123456789', 'valid', '', 'tax_id'],
  ['webhook', 'DE', '', undefined, '', undefined],
  ['webhook', 'DE', 'DE123456789', 'invalid', '', undefined],
] as const)('compares %s buyer %s %s (%s) with DE %s', async (first, country, nip, vies, vat, expected) => {
  const order = await paidOrder();
  order.session.ui_mode = 'elements';
  order.session.automatic_tax.enabled = true;
  order.session.customer_details.address.country = 'DE';
  order.session.customer_details.tax_ids = vat ? [{ type: 'eu_vat', value: vat }] : [];
  await db.from('payment_transactions').update({ order_details: {
    buyer: { v: 1, country, nip, tax_id_vies: vies, needs_invoice: !!nip },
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
