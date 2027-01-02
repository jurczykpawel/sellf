/** Paid Stripe order with real queue, invoice persistence, license and mailbox. */
import { execFileSync } from 'node:child_process';
import { afterEach, expect, vi } from 'vitest';
import { POST } from '@/app/api/webhooks/stripe/route';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { verifyPaymentIntent, verifyPaymentSession } from '@/lib/payment/verify-payment';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { stripeInstanceMetadata } from '@/lib/stripe/instance-marker';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { deleteAuthUserByEmail } from '../../helpers/db-cleanup';
import { searchMessages, waitForEmail } from '../../helpers/mailpit';
import checkout from '../../fixtures/stripe/checkout_completed_receiver.json';
import company from '../../fixtures/stripe/embedded-company-customer.json';
import intent from '../../fixtures/stripe/dispute_payment_intent_won.json';

const sinks = vi.hoisted(() => {
  vi.stubEnv('DISPOSABLE_EMAIL_WHITELIST', 'example.com');
  return {
    disputes: vi.fn(), charge: vi.fn(), refunds: vi.fn(), dispute: vi.fn(), retrieve: vi.fn(), list: vi.fn(), intent: vi.fn(),
    purchase: vi.fn(async () => {}), issue: vi.fn(async () => ({ success: true, id: 'test', number: '1' })),
  };
});
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'stripe-signature': 't=1,v1=test' }) }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn, unstable_noStore: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({
  verifyWebhookSignature: JSON.parse,
  getStripeServer: async () => ({
    checkout: { sessions: { retrieve: sinks.retrieve, list: sinks.list, listLineItems: async () => ({ data: [] }) } },
    paymentIntents: { retrieve: sinks.intent }, disputes: { list: sinks.disputes, retrieve: sinks.dispute },
    charges: { retrieve: sinks.charge },
    refunds: { list: sinks.refunds, retrieve: async () => (await sinks.refunds()).data[0] },
  }),
}));
vi.mock('@/lib/invoicing/config', () => ({
  readInvoiceConfig: async () => ({ provider: 'fakturownia', mode: 'auto', instance_id: 'test', domain: 'test', template: '{product}' }),
  configuredProvider: async () => ({ exchangeCurrencies: ['PLN'], findByExternalKey: async () => null, issue: sinks.issue }),
}));
vi.mock('@/lib/tracking', async original => ({
  ...await original<typeof import('@/lib/tracking')>(), trackServerSideConversion: sinks.purchase,
}));

export { sinks };
export const db = createAdminClient();
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  while (cleanups.length) await cleanups.pop()!();
});

/** Fail one kind of write for this order until the test requests redelivery. */
export function interruptWrite(session: string, condition: string, code = '57014') {
  if (!/^\w+$/.test(session)) throw new Error('Expected local fixture reference');
  const name = 'interrupt_' + crypto.randomUUID().replaceAll('-', '');
  const sql = (input: string) => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql',
    '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-1'], { input });
  sql(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
      BEGIN RAISE EXCEPTION 'fixture' USING ERRCODE = '${code}'; END $$;
      CREATE TRIGGER ${name} BEFORE UPDATE ON public.payment_transactions FOR EACH ROW
      WHEN (NEW.session_id = '${session}' AND (${condition})) EXECUTE FUNCTION public.${name}();`);
  let active = true;
  const restore = () => {
    if (active) sql(`DROP TRIGGER ${name} ON public.payment_transactions; DROP FUNCTION public.${name}();`);
    active = false;
  };
  cleanups.push(async () => restore());
  return restore;
}

/** A converted order (C1 quote): the charged amount and currency, `gross` when Stripe Tax adds VAT to a net line. */
export interface Quote { currency: string; amount: number; gross?: number; fx: Record<string, Json> & { base_amount: number } }

export async function paidOrder(quote?: Quote) {
  vi.stubEnv('E2E_MODE', 'true');
  const key = crypto.randomUUID().replaceAll('-', '');
  const product = crypto.randomUUID(), endpoint = crypto.randomUUID(), email = key + '@example.com';
  const metadata = { product_id: product, email, ...await stripeInstanceMetadata() };
  const charged = quote?.gross ?? quote?.amount ?? 10000, currency = quote?.currency ?? 'PLN';
  const factor = currency === 'JPY' ? 1 : 100, price = quote ? quote.amount / factor : 100;
  const pi = { ...intent, id: 'pi_' + key, receipt_email: email, metadata, amount: charged, amount_received: charged,
    currency: currency.toLowerCase(), status: 'succeeded' };
  const session = { ...checkout.data.object, id: 'cs_test_' + key, payment_intent: pi.id, metadata,
    customer_email: email, customer_details: { ...company, email }, amount_total: pi.amount, amount_subtotal: quote?.amount ?? pi.amount, currency: pi.currency };
  sinks.disputes.mockResolvedValue({ data: [] });
  sinks.list.mockResolvedValue({ data: [session] });
  sinks.retrieve.mockResolvedValue(session);
  sinks.intent.mockResolvedValue(pi);
  const dispatch = vi.spyOn(WebhookDispatcher, 'dispatch').mockResolvedValue({
    ok: true, httpStatus: 200, responseBody: '', errorMessage: null, durationMs: 1,
  });
  const settings = (await db.from('shop_config').select('id,supabase_buyer_emails').single().throwOnError()).data;
  const seller = (await db.auth.admin.createUser({ email: 'seller-' + email, email_confirm: true })).data.user!;
  let id: string | undefined;
  cleanups.push(async () => {
    await db.from('shop_config').update({ supabase_buyer_emails: settings.supabase_buyer_emails }).eq('id', settings.id).throwOnError();
    await db.from('webhook_endpoints').delete().eq('id', endpoint).throwOnError();
    if (id) await db.from('invoices').delete().eq('transaction_id', id).throwOnError();
    for (const table of ['issued_licenses','guest_purchases','user_product_access','payment_line_items','payment_transactions'] as const) {
      await db.from(table).delete().eq('product_id', product).throwOnError();
    }
    await db.from('checkout_attribution').delete().eq('ref', session.id).throwOnError();
    await db.from('products').delete().eq('id', product).throwOnError();
    await db.from('seller_license_keys').delete().eq('seller_id', seller.id).throwOnError();
    await db.auth.admin.deleteUser(seller.id);
    await deleteAuthUserByEmail(db, email);
  });
  await db.from('shop_config').update({ supabase_buyer_emails: true }).eq('id', settings.id).throwOnError();
  await storeSellerKey(db, { sellerId: seller.id, ...generateSellerKeypair(), custody: 'managed' });
  await db.from('products').insert({ id: product, slug: key, name: 'Course', price: 100, currency: 'PLN',
    is_active: true, seller_id: seller.id, issue_license_on_purchase: true, license_tier: 'pro' }).throwOnError();
  const placed = await db.rpc('place_order', {
    p_order: { product_id: product, session_id: session.id, currency, customer_email: email, ...(quote && { fx: quote.fx }) },
    p_lines: [{ product_id: product, item_type: 'main_product', quantity: 1, unit_price: price, total_price: price,
      discounted_total: price, currency, product_name: 'Course', tax_behavior: quote?.gross ? 'exclusive' : 'inclusive',
      ...(quote && { base_discounted_total: quote.fx.base_amount / 100 }) }],
  }).throwOnError();
  id = (placed.data as { transaction_id: string }).transaction_id;
  await db.rpc('store_checkout_attribution', { p_ref: session.id, p_payload: { consent: 'marketing' } }).throwOnError();
  await db.from('webhook_endpoints').insert({ id: endpoint, url: 'https://localhost/receive', secret: 'whsec_test',
    events: ['purchase.completed', 'refund.issued', 'refund.updated', 'dispute.created'], product_filter_mode: 'selected' }).throwOnError();
  await db.from('webhook_endpoint_products').insert({ webhook_endpoint_id: endpoint, product_id: product }).throwOnError();
  const post = async (type: string, object: unknown) => (await POST(new Request('http://localhost/api/webhooks/stripe', {
    method: 'POST', body: JSON.stringify({ id: crypto.randomUUID(), type, data: { object } }),
  }) as never)).status;
  return {
    id, session, pi, endpoint, post, webhook: () => post('checkout.session.completed', session), intent: () => post('payment_intent.succeeded', pi),
    verify: () => verifyPaymentSession(session.id, null), verifyIntent: () => verifyPaymentIntent(pi.id, null),
    async checkDelivery() {
      const licenses = (await db.from('issued_licenses').select('license_key').eq('order_id', pi.id).throwOnError()).data;
      expect(licenses).toHaveLength(1);
      expect((await waitForEmail(email)).HTML).toContain(licenses[0].license_key);
      expect(await searchMessages(email)).toHaveLength(1);
      expect(dispatch.mock.calls.filter(([target]) => target.id === endpoint)).toHaveLength(1);
      expect((await db.from('webhook_logs').select('id').eq('endpoint_id', endpoint)).data).toHaveLength(1);
      expect(sinks.issue).toHaveBeenCalledTimes(1);
      expect(sinks.purchase).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        eventName: 'Purchase', eventId: 'purchase_' + session.id, hasConsent: true,
      }));
    },
  };
}
