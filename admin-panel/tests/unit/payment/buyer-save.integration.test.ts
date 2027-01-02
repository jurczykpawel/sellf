import { expect, it, vi } from 'vitest';
import { db, interruptWrite, paidOrder, sinks } from './paid-order-fixture';
import { readBuyerPayload } from '@/lib/webhooks/buyer-payload-storage';
import { handleInvoicePaid } from '@/app/api/webhooks/stripe/subscription-handlers';
import { mapVerifiedPaymentToStatus } from '@/lib/payment/verify-payment';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import type Stripe from 'stripe';
import company from '../../fixtures/stripe/embedded-company-customer.json';
import recordedInvoice from '../../fixtures/stripe/invoice_paid_cycle.json';
import recordedSub from '../../fixtures/stripe/subscription_before_cancel.json';
import recordedCheckout from '../../fixtures/stripe/initial-subscription-purchase.json';

const buyerWrite = "NEW.order_details->'buyer' IS DISTINCT FROM OLD.order_details->'buyer'";

const longName = 'Anna '.padEnd(199, 'K');
const longStreet = 'Krótka '.padEnd(299, 'a');
const boundaries = [
  { field: 'name', name: longName + '😀', street: company.address.line1, full_name: longName + '\uFFFD', address: company.address.line1 },
  { field: 'street', name: 'Anna Nowak', street: longStreet + '😀', full_name: 'Anna Nowak', address: longStreet + '\uFFFD' },
];
function checkoutBuyer(input: typeof boundaries[number]) {
  return { individual_name: input.name, address: { ...company.address, line1: input.street } };
}

it.each(boundaries)('saves the buyer and delivers a one-time order with an emoji at the $field limit', async input => {
  const order = await paidOrder();
  Object.assign(order.session.customer_details, checkoutBuyer(input));
  expect(await order.webhook()).toBe(200);
  const saved = await db.from('payment_transactions').select('order_details,fulfillment_pending').eq('id', order.id).single().throwOnError();
  expect(saved.data).toMatchObject({ fulfillment_pending: false, order_details: {
    buyer: { first_name: 'Anna', full_name: input.full_name, address: input.address, nip: '5260250274' },
  } });
  expect(sinks.issue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    buyer: expect.objectContaining({ street: input.address, nip: '5260250274' }),
  }));
  await order.checkDelivery();
});

it.each(['webhook', 'intent', 'verify', 'verifyIntent'] as const)('waits for the invoice buyer on %s', async path => {
  const order = await paidOrder();
  const restore = interruptWrite(order.session.id, buyerWrite);
  const first = await order[path]();
  if (typeof first === 'number') expect.soft(first).toBe(500);
  else expect.soft(mapVerifiedPaymentToStatus(first).paymentStatus).toBe('received');
  expect.soft(sinks.issue).not.toHaveBeenCalled();
  expect.soft(sinks.purchase).not.toHaveBeenCalled();
  restore();
  const next = await order[path]();
  if (typeof next === 'number') expect(next).toBe(200);
  else expect(mapVerifiedPaymentToStatus(next).paymentStatus).toBe('magic_link_sent');
  expect(await order.webhook()).toBe(200);
  expect(sinks.issue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    buyer: expect.objectContaining({ nip: '5260250274', street: 'Krótka 2', city: 'Kraków', postalCode: '30-001' }),
  }));
  await order.checkDelivery();
});

it('does not defer delivery for permanently invalid buyer data', async () => {
  const order = await paidOrder();
  interruptWrite(order.session.id, buyerWrite, '22023');
  expect(await order.webhook()).toBe(200);
  await order.checkDelivery();
});

const taxCases = [
  { name: 'first', used: 'false', expected: 'tax_id' },
  { name: 'both', country: 'DE', used: 'false', expected: 'both' },
  { name: 'matching', used: 'true', expected: undefined },
  { name: 'country', country: 'DE', used: 'true', expected: 'country' },
  { name: 'renewal', used: 'false', expected: undefined },
  { name: 'earlier checkout', country: 'DE', used: undefined, expected: undefined },
  { name: 'session unavailable', used: 'false', expected: undefined },
];
it.each([
  ...taxCases.map(tax => ({ source: 'checkout', case: tax.name, input: null, tax })),
  { source: 'checkout', case: 'retry', input: null }, { source: 'subscription', case: 'retry', input: null },
  ...boundaries.map(input => ({ source: 'checkout', case: input.field, input })),
])('books one subscription invoice with the buyer from $source (case $case)', async row => {
  const { source, input } = row;
  const tax = 'tax' in row ? row.tax : undefined;
  const key = crypto.randomUUID().replaceAll('-', '');
  const email = key + '@example.com', product = crypto.randomUUID(), endpoint = crypto.randomUUID();
  const unavailable = tax?.name === 'session unavailable';
  const uid = (await db.auth.admin.createUser({ email, email_confirm: !unavailable })).data.user!.id;
  const companyFields = { nip: company.tax_ids[0].value, address: company.address.line1, needs_invoice: 'true' };
  const sub = { ...recordedSub, id: 'sub_' + key, customer: 'cus_' + key,
    metadata: { product_id: product, ...(source === 'subscription' ? companyFields : {}) } };
  const sample = recordedInvoice.data.object;
  const invoice = { ...sample, id: 'in_' + key, customer: sub.customer, customer_email: email,
    parent: { ...sample.parent, subscription_details: { ...sample.parent.subscription_details, subscription: sub.id } },
    payments: { data: [], has_more: false } } as unknown as Stripe.Invoice;
  const session = { ...recordedCheckout.checkout, id: 'cs_test_' + key, customer: sub.customer,
    subscription: sub.id, metadata: {}, customer_details: { ...company, email, ...(input && checkoutBuyer(input)) } };
  if (tax) {
    if (tax.name !== 'renewal') invoice.billing_reason = 'subscription_create';
    Object.assign(session, { ui_mode: 'elements', automatic_tax: { enabled: true }, tax_id_collection: { enabled: true },
      metadata: { ...companyFields, country: tax.country ?? 'PL', nip: 'PL5260250274', stripe_tax_id_used: tax.used } });
  }
  const stripe = { subscriptions: { retrieve: async () => sub },
    checkout: { sessions: { list: async () => {
      if (unavailable) throw new Error('Unavailable');
      return { data: source === 'checkout' ? [session] : [] };
    } } } } as unknown as Stripe;
  const deliver = () => handleInvoicePaid(invoice, db, db, stripe);
  const dispatch = vi.spyOn(WebhookDispatcher, 'dispatch').mockResolvedValue({
    ok: true, httpStatus: 200, responseBody: '', errorMessage: null, durationMs: 1,
  });
  try {
    await db.from('products').insert({ id: product, name: 'Course', slug: key, price: 0, currency: 'PLN',
      product_type: 'subscription', recurring_price: 11, billing_interval: 'month', billing_interval_count: 1,
      stripe_price_id: sub.items.data[0].price.id }).throwOnError();
    await db.from('webhook_endpoints').insert({ id: endpoint, url: 'https://localhost/receive', secret: 'whsec_test',
      events: ['invoice.paid'], product_filter_mode: 'selected' }).throwOnError();
    await db.from('webhook_endpoint_products').insert({ webhook_endpoint_id: endpoint, product_id: product }).throwOnError();
    if ((!input && !tax) || tax?.name === 'first') {
      const restore = interruptWrite(invoice.id!, buyerWrite);
      expect.soft((await deliver()).processed).toBe(false);
      expect.soft(dispatch).not.toHaveBeenCalled();
      restore();
      if (tax) Object.assign(session.metadata, { stripe_tax_id_used: 'true' });
    }
    expect((await deliver()).processed).toBe(true);
    expect((await deliver()).processed).toBe(true);
    const saved = await db.from('payment_transactions').select('order_details,fulfillment_pending,metadata').eq('stripe_invoice_id', invoice.id!).single().throwOnError();
    const buyer = input ? { first_name: 'Anna', full_name: input.full_name, address: input.address } : { address: 'Krótka 2' };
    expect(saved.data.fulfillment_pending).toBe(false);
    if (unavailable) {
      const queued = await db.from('auth_mail_retries').select('id').eq('email', email).eq('kind', 'post_checkout').throwOnError();
      expect(queued.data).toHaveLength(1);
      expect((await db.auth.admin.updateUserById(uid, { email_confirm: true })).error).toBeNull();
    } else {
      expect(saved.data.order_details).toMatchObject({ buyer: { nip: tax ? 'PL5260250274' : '5260250274', ...buyer } });
    }
    expect((saved.data.metadata as Record<string, unknown>).tax_mismatch).toBe(tax?.expected);
    const log = await db.from('webhook_logs').select('payload').eq('endpoint_id', endpoint).single().throwOnError();
    const event = await readBuyerPayload(log.data.payload) as { data: { invoice: Record<string, unknown> } };
    expect(event.data.invoice.taxMismatch).toBe(tax?.expected);
    expect((await db.from('user_product_access').select('id').eq('product_id', product).eq('user_id', uid).throwOnError()).data).toHaveLength(1);
    expect(dispatch.mock.calls.filter(([target]) => target.id === endpoint)).toHaveLength(1);
  } finally {
    if (unavailable) await db.from('auth_mail_retries').delete().eq('email', email).throwOnError();
    await db.from('webhook_endpoints').delete().eq('id', endpoint).throwOnError();
    for (const table of ['user_product_access', 'payment_transactions', 'subscriptions'] as const) {
      await db.from(table).delete().eq('product_id', product).throwOnError();
    }
    await db.from('products').delete().eq('id', product).throwOnError();
    await db.auth.admin.deleteUser(uid);
  }
});
