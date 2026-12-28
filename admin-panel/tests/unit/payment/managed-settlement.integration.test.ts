/** Stripe sandbox excerpts (MP0 t2a/t2e/t2i/t3a/t2j), with local session, buyer and product identifiers. */
import { createClient } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/webhooks/stripe/route';
import { POST as verifyReceipt } from '@/app/api/verify-payment/route';
import { mapVerifiedPaymentToStatus, verifyPaymentIntent, verifyPaymentSession } from '@/lib/payment/verify-payment';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { mutateInvoice } from '@/lib/actions/invoicing';
import { resolvePaymentRefBuyer } from '@/lib/auth/magic-link/payment-ref';
import { operateTransfer } from '@/lib/orders/bank-transfer-admin';
import * as adminClients from '@/lib/supabase/admin';
import { deleteAuthUserByEmail } from '../../helpers/db-cleanup';
import { issueInvoiceForTransaction, issuedInvoice, retryInvoices } from '@/lib/invoicing/service';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { searchMessages, waitForEmail } from '../../helpers/mailpit';
import samples from './managed-tax.json';
import events from './managed-events.json';
import * as bundle from '@/lib/services/bundle-order';

const stub = vi.hoisted(() => ({
  visitor: null as { id: string; email?: string } | null, actor: '', list: vi.fn(), retrieve: vi.fn(), lines: vi.fn(), intent: vi.fn(),
  disputes: vi.fn(), charge: vi.fn(), refund: vi.fn(),
  provider: { markPaid: vi.fn(), findByExternalKey: vi.fn(async () => null), issue: vi.fn(async () => ({ success: true, id: 'test', number: '1' })) },
}));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: (run: (ctx: unknown) => unknown) => run({ dataClient: db, user: { id: stub.actor } }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: stub.visitor } }) } }) }));
vi.mock('@/lib/rate-limiting', async original => ({
  ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true,
}));
vi.mock('next/headers', () => ({ headers: async () => ({ get: () => 't=1,v1=signature' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn, unstable_noStore: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({
  verifyWebhookSignature: JSON.parse,
  getStripeServer: async () => ({
    checkout: { sessions: { retrieve: stub.retrieve, list: stub.list, listLineItems: stub.lines } },
    paymentIntents: { retrieve: stub.intent }, disputes: { list: stub.disputes }, charges: { retrieve: stub.charge }, refunds: { retrieve: stub.refund },
  }),
}));
vi.mock('@/lib/invoicing/config', () => ({
  readInvoiceConfig: async () => ({ provider: 'fakturownia', mode: 'auto', instance_id: 'test', domain: 'test', template: '{product}' }),
  configuredProvider: async () => stub.provider,
}));
vi.mock('@/lib/license/resolve', () => ({ checkFeature: async (feature: string) => feature === 'license-key-issuance' }));
vi.mock('@/lib/services/product-validation', () => ({ ProductValidationService: { validateEmail: async () => true } }));
vi.mock('@/lib/tracking', () => ({ generatePurchaseEventId: () => 'test', trackServerSideConversion: async () => {} }));

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const post = (type: string, object: unknown) => POST(new Request('http://localhost/api/webhooks/stripe', {
  method: 'POST', body: JSON.stringify({ id: crypto.randomUUID(), type, data: { object } }),
}) as never);

let settings: { id: string; managed_payments_enabled: boolean; supabase_buyer_emails: boolean } | undefined;
afterEach(async () => {
  stub.visitor = null;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  if (settings) {
    const { id, ...saved } = settings;
    settings = undefined;
    await db.from('shop_config').update(saved).eq('id', id).throwOnError();
  }
});

async function receipt(id: string, visitor: typeof stub.visitor = null) {
  stub.visitor = visitor;
  const response = await verifyReceipt(new Request('http://localhost/api/verify-payment', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: id }),
  }) as never);
  const body = await response.json();
  for (const field of ['customer_email', 'amount_total', 'currency', 'metadata', 'oto_info', 'access_expires_at']) {
    expect(body).not.toHaveProperty(field);
  }
  return { status: response.status, body };
}

it.each(['checkout.session.completed', 'payment_intent.succeeded'])('acknowledges external Managed Payment Links for %s', async event => {
  const key = crypto.randomUUID().replaceAll('-', '');
  const intent = { id: 'pi_' + key, status: 'succeeded', metadata: {}, receipt_email: null, managed_payments: { enabled: true } };
  const session = { id: 'cs_test_' + key, mode: 'payment', status: 'complete', payment_status: 'paid',
    metadata: {}, payment_intent: intent.id, payment_link: 'plink_' + key, managed_payments: { enabled: true },
    amount_total: 50000, currency: 'pln', customer_details: { email: key + '@example.com' } };
  stub.list.mockResolvedValue({ data: [session] });
  const errors = vi.spyOn(console, 'error');
  const object = event === 'payment_intent.succeeded' ? intent : session;
  expect((await post(event, object)).status).toBe(200);
  expect(errors).not.toHaveBeenCalled();
  if (event === 'payment_intent.succeeded') {
    stub.list.mockResolvedValueOnce({ data: [] });
    expect((await post(event, intent)).status).toBe(200);
  }
  stub.retrieve.mockResolvedValue(session);
  expect(await receipt(session.id)).toMatchObject({ status: 404, body: { access_granted: false } });
  expect((await db.from('admin_actions').select('id').in('target_id', [session.id, intent.id]).throwOnError()).data).toEqual([]);
  expect(stub.lines).not.toHaveBeenCalled();
  expect(stub.provider.issue).not.toHaveBeenCalled();
  expect((await db.from('payment_transactions').select('id')
    .or(`session_id.eq.${session.id},stripe_payment_intent_id.eq.${intent.id}`).throwOnError()).data).toEqual([]);
  expect((await db.from('guest_purchases').select('id').eq('session_id', session.id).throwOnError()).data).toEqual([]);
  expect((await db.from('issued_licenses').select('id').eq('order_id', intent.id).throwOnError()).data).toEqual([]);
  expect(await searchMessages(session.customer_details.email)).toHaveLength(0);
  expect((await post(event, { ...object, metadata: { sellf_instance: await getStripeInstanceId() } })).status).toBe(500);
  stub.list.mockResolvedValue({ data: [] });
  const unavailable = createClient<import('@/types/database').Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { fetch: (input, init) => new URL(input instanceof Request ? input.url : input).pathname.endsWith('/payment_transactions')
      ? Promise.resolve(new Response('{}', { status: 400 })) : fetch(input, init) },
  });
  vi.spyOn(adminClients, 'createAdminClient').mockReturnValue(unavailable);
  expect((await post(event, object)).status).toBe(500);
});

it.each([
  ['webhook', 'account', 'managed'], ['verify', 'account', 'managed'],
  ['webhook', 'guest', 'managed'], ['verify', 'guest', 'managed'],
  ['intent', 'account', 'managed'], ['verify-intent', 'guest', 'managed'],
  ['session-by-intent', 'guest', 'managed'], ['unmarked', 'guest', 'managed'],
  ['signed-out-verify', 'account', 'managed'], ['signed-out-webhook', 'account', 'managed'],
  ['missing-total', 'guest', 'managed'], ['missing-line-tax', 'guest', 'managed'], ['unmatched', 'account', 'managed'],
  ['early-dispute', 'account', 'managed'], ['dispute-during-tax', 'account', 'managed'], ['refund-during-tax', 'account', 'managed'],
  ['tax-retry', 'guest', 'managed'], ['concurrent', 'account', 'managed'], ['webhook', 'account', 'direct'],
] as const)('settles once with %s first for %s (%s)', async (first, buyer, mode) => {
  const key = crypto.randomUUID().replaceAll('-', '');
  const email = `buyer-${key}@example.com`;
  const linkEmail = buyer === 'guest' || mode === 'direct' ? email : `link-${key}@example.com`;
  const product = crypto.randomUUID(), endpoint = crypto.randomUUID();
  const seller = (await db.auth.admin.createUser({ email: `seller-${key}@example.com`, email_confirm: true })).data.user!;
  stub.actor = seller.id;
  const user = buyer === 'account' ? (await db.auth.admin.createUser({ email, email_confirm: true })).data.user : null;
  let transactionId: string | undefined;
  const managed = mode === 'managed';
  const marker = await getStripeInstanceId();
  const pi = { id: 'pi_' + key, status: 'succeeded', metadata: first === 'unmarked' ? {} : { sellf_instance: marker }, managed_payments: { enabled: managed }, receipt_email: null, amount: 50000, currency: 'pln' };
  const sample = first === 'tax-retry' ? samples.t2e : samples.t2a;
  const unavailable = first === 'missing-total';
  const partial = first === 'unmatched' || first === 'missing-line-tax';
  const tax = unavailable ? null : sample.amount_tax;
  const net = tax === null ? null : 50000 - tax;
  const session = {
    id: 'cs_test_' + key, mode: 'payment', status: 'complete', payment_status: 'paid',
    metadata: first === 'unmarked' ? {} : { product_id: product, sellf_instance: marker, locale: 'pl' },
    managed_payments: { enabled: managed }, customer_details: { email: linkEmail, address: { country: sample.country } },
    amount_total: 50000, amount_subtotal: 50000, currency: 'pln', payment_intent: pi.id,
    presentment_details: sample.presentment_details, total_details: unavailable ? {} : { amount_tax: tax }, automatic_tax: { enabled: !managed },
  };
  stub.disputes.mockResolvedValue({ data: [] });
  stub.intent.mockResolvedValue(pi);
  stub.retrieve.mockImplementation(async id => {
    if (id !== session.id) throw new Error('Unknown session');
    return session;
  });
  stub.list.mockResolvedValue({ data: [session] });
  const line = { ...sample.lines[0], price: { product: { metadata: { product_id: first === 'unmatched' ? crypto.randomUUID() : product } } } };
  if (first === 'missing-line-tax') Reflect.deleteProperty(line, 'amount_tax');
  stub.lines.mockResolvedValue({ data: [line] });
  const warnings = vi.spyOn(console, 'warn');
  const dispatch = vi.spyOn(WebhookDispatcher, 'dispatch').mockResolvedValue({
    ok: true, httpStatus: 200, responseBody: '', errorMessage: null, durationMs: 1,
  });
  try {
    settings = (await db.from('shop_config').select('id,managed_payments_enabled,supabase_buyer_emails').single().throwOnError()).data;
    await db.from('shop_config').update({ managed_payments_enabled: true, supabase_buyer_emails: true }).eq('id', settings.id).throwOnError();
    await db.from('admin_users').upsert({ user_id: seller.id }, { onConflict: 'user_id', ignoreDuplicates: true }).throwOnError();
    await storeSellerKey(db, { sellerId: seller.id, ...generateSellerKeypair(), custody: 'managed' });
    await db.from('products').insert({ id: product, name: 'Course', slug: key, price: 500, currency: 'PLN', is_active: true,
      sales_mode: mode, stripe_tax_code: 'txcd_20060258', seller_id: seller.id, issue_license_on_purchase: true, license_tier: 'pro' }).throwOnError();
    const { data: placed } = await db.rpc('place_order', {
      p_order: { product_id: product, sales_mode: mode, session_id: session.id, currency: 'PLN',
        customer_email: user ? email : 'pending@sellf.app', user_id: user?.id },
      p_lines: [{ product_id: product, item_type: 'main_product', quantity: 1, unit_price: 500, total_price: 500,
        discounted_total: 500, currency: 'PLN', product_name: 'Course', tax_behavior: 'inclusive' }],
    }).throwOnError();
    const id = placed.transaction_id;
    transactionId = id;
    await db.from('products').update({ sales_mode: managed ? 'direct' : 'managed', vat_exempt: true }).eq('id', product).throwOnError();
    await db.from('webhook_endpoints').insert({ id: endpoint, url: 'https://localhost/receive', secret: 'whsec_test',
      events: ['purchase.completed','dispute.created','dispute.closed','refund.issued'], product_filter_mode: 'selected' }).throwOnError();
    await db.from('webhook_endpoint_products').insert({ webhook_endpoint_id: endpoint, product_id: product }).throwOnError();
    const webhook = () => post('checkout.session.completed', session);
    const intent = () => post('payment_intent.succeeded', pi);
    const verify = () => verifyPaymentSession(session.id, user);
    if (managed) {
      const other = await receipt(session.id, user ? { ...seller, email: linkEmail } : seller);
      expect(other).toMatchObject({ status: 403, body: { access_granted: false, error_code: 'ACCOUNT_MISMATCH' } });
      expect((await db.from('user_product_access').select('id').eq('product_id', product).throwOnError()).data).toEqual([]);
      expect((await db.from('guest_purchases').select('id').eq('product_id', product).throwOnError()).data).toEqual([]);
      const errors = vi.spyOn(console, 'error');
      expect((await post('invoice.paid', { billing_reason: 'manual', parent: null, issuer: { type: 'stripe' }, account_name: 'Link' })).status).toBe(200);
      expect(errors).not.toHaveBeenCalled();
      expect((await post('payment_intent.succeeded', { ...pi, metadata: { sellf_instance: 'other' } })).status).toBe(200);
      expect((await post('checkout.session.completed', { ...session, metadata: { sellf_instance: 'other' } })).status).toBe(200);
      expect(stub.list).not.toHaveBeenCalled();
      if (first === 'unmarked') {
        await db.from('payment_transactions').update({ stripe_payment_intent_id: pi.id }).eq('id', id).throwOnError();
        stub.list.mockResolvedValueOnce({ data: [] });
        expect((await intent()).status).toBe(500);
      }
      if (first === 'intent') {
        stub.list.mockResolvedValueOnce({ data: [{ ...session, status: 'open', payment_status: 'unpaid' }] });
        expect((await intent()).status).toBe(500);
        stub.list.mockResolvedValueOnce({ data: [] });
        expect((await intent()).status).toBe(500);
      }
      expect((await db.from('payment_transactions').select('status').eq('id', id).single()).data?.status).toBe('pending');
    }
    if (first === 'early-dispute' || first === 'dispute-during-tax' || first === 'refund-during-tax') {
      const partialRefund = first === 'refund-during-tax';
      const charge = { id: 'ch_' + key, created: Math.floor(Date.now() / 1000), payment_intent: pi.id,
        currency: 'pln', amount: 50000, amount_refunded: partialRefund ? 10000 : 0 };
      const dispute = { ...events.open, id: 'du_' + key, charge: charge.id, payment_intent: pi.id };
      const refund = { ...events.first, id: 're_' + key, charge: charge.id, payment_intent: pi.id, metadata: {} };
      stub.charge.mockResolvedValue(charge);
      stub.refund.mockResolvedValue(refund);
      const change = () => partialRefund ? post('refund.created', refund) : post('charge.dispute.created', dispute);
      const sent = () => dispatch.mock.calls.filter(([target]) => target.id === endpoint).map(call => call[2]);
      const state = async () => (await db.from('payment_transactions')
        .select('status,fulfillment_pending,paid_at,tax_liability').eq('id',id).single().throwOnError()).data;
      const rights = async (active: boolean) => {
        const access = await db.from('user_product_access').select('id').eq('product_id',product)
          .eq('user_id',user!.id).or('access_expires_at.is.null,access_expires_at.gt.now').throwOnError();
        expect(access.data).toHaveLength(active ? 1 : 0);
        const license = await db.from('issued_licenses').select('revoked_at,revoked_by_dispute_id')
          .eq('order_id',pi.id).single().throwOnError();
        expect(license.data).toEqual({ revoked_at: active ? null : expect.any(String), revoked_by_dispute_id: active ? null : dispute.id });
      };
      if (first === 'early-dispute') {
        stub.disputes.mockResolvedValue({ data: [dispute] });
        // Interrupt after issuing a suspended key, before fulfillment can clear its flag.
        const issue = bundle.issueLicensesForOrder;
        vi.spyOn(bundle, 'issueLicensesForOrder').mockImplementationOnce(async (...args) => {
          await issue(...args);
          throw new Error('Interrupted after license issuance');
        });
        expect((await webhook()).status).toBe(500);
        await rights(false);
        expect((await webhook()).status).toBe(200);
        expect(await state()).toMatchObject({ status: 'disputed', fulfillment_pending: true, paid_at: null });
        await rights(false);
      } else {
        stub.lines.mockRejectedValueOnce(new Error('Stripe temporarily unavailable'));
        expect((await webhook()).status).toBe(500);
        expect(await state()).toMatchObject({ status: 'completed', fulfillment_pending: true, paid_at: null, tax_liability: null });
        expect((await db.from('issued_licenses').select('id').eq('order_id',pi.id).throwOnError()).data).toEqual([]);
        expect((await change()).status).toBe(500);
        expect(sent()).toEqual([]);
        expect((await webhook()).status).toBe(200);
        expect(await state()).toMatchObject({ status: 'completed', fulfillment_pending: false, tax_liability: 'stripe' });
        await rights(true);
        for (let i = 0; i < 2; i++) expect((await change()).status).toBe(200);
        expect((await state()).status).toBe(partialRefund ? 'partially_refunded' : 'disputed');
        await rights(partialRefund);
      }
      if (!partialRefund) {
        for (let i = 0; i < 2; i++) {
          expect((await post('charge.dispute.closed', { ...dispute, status: 'won' })).status).toBe(200);
          await rights(true);
        }
      }
      const expected = first === 'early-dispute' ? [] : [{ event: 'purchase.completed', data: { order: { taxLiability: 'stripe' } } }];
      const changes = partialRefund ? ['refund.issued'] : ['dispute.created','dispute.closed'];
      expect(sent()).toMatchObject([...expected, ...changes.map(event => ({ event, data: { payment: { taxLiability: 'stripe' } } }))]);
      return;
    }
    if (first === 'signed-out-verify' || first === 'signed-out-webhook') {
      if (first === 'signed-out-webhook') expect((await webhook()).status).toBe(200);
      const anonymous = await receipt(session.id);
      expect(anonymous).toMatchObject({ status: 200, body: { requires_login: true, send_magic_link: true } });
      expect(mapVerifiedPaymentToStatus(anonymous.body).paymentStatus).toBe('magic_link_sent');
    } else if (first === 'session-by-intent') {
      expect(await verifyPaymentSession(pi.id, user)).toMatchObject({ session_id: session.id, customer_email: email });
      expect(stub.list).toHaveBeenCalledWith({ payment_intent: pi.id, limit: 1 });
    } else if (first === 'tax-retry') {
      stub.lines.mockRejectedValueOnce(new Error('Stripe temporarily unavailable'));
      expect((await webhook()).status).toBe(500);
      expect(dispatch).not.toHaveBeenCalled();
      expect((await webhook()).status).toBe(200);
    } else if (first === 'verify-intent') expect((await verifyPaymentIntent(pi.id, user)).customer_email).toBe(email);
    else if (first === 'intent' || first === 'unmarked') expect((await intent()).status).toBe(200);
    else if (first === 'verify') expect((await verify()).customer_email).toBe(email);
    else if (first === 'concurrent') await Promise.all([webhook(), verify()]);
    else expect((await webhook()).status).toBe(200);
    const read = () => db.from('payment_transactions').select('*').eq('id', id).single().throwOnError();
    expect((await read()).data).toMatchObject({ status: 'completed', customer_email: email, user_id: user?.id ?? null });
    for (let i = 0; i < 3; i++) {
      expect((await verify()).customer_email).toBe(email);
      expect((await webhook()).status).toBe(200);
      if (managed) expect((await intent()).status).toBe(200);
    }
    const expectedStatus = unavailable ? 'unavailable' : partial ? 'partial' : 'captured';
    expect((await read()).data).toMatchObject({ tax_snapshot_status: expectedStatus, amount: 50000, currency: 'PLN', tax_total: tax, net_total: net,
      presentment_amount: sample.presentment_details?.presentment_amount ?? null,
      presentment_currency: sample.presentment_details ? 'GBP' : null,
      tax_liability: unavailable || partial ? 'review' : managed ? 'stripe' : null, fulfillment_pending: false });
    if (unavailable || partial) {
      const review = warnings.mock.calls.filter(([message]) => String(message).includes('[tax-snapshot]'));
      expect(review).toHaveLength(1);
      expect(JSON.stringify(review)).toContain(first);
      expect(JSON.stringify(review)).not.toContain(email);
      expect(JSON.stringify(review)).not.toContain(linkEmail);
    }
    expect((await db.from('payment_line_items').select('tax_amount,vat_exempt').eq('transaction_id', id)).data)
      .toMatchObject(partial ? [{ tax_amount: null }] : [{ tax_amount: sample.amount_tax, vat_exempt: false }]);
    const access = user ? db.from('user_product_access').select('id').eq('user_id', user.id)
      : db.from('guest_purchases').select('id').eq('customer_email', email);
    expect((await access.eq('product_id', product)).data).toHaveLength(1);
    const { data: licenses } = await db.from('issued_licenses').select('license_key,email').eq('order_id', pi.id).throwOnError();
    expect(licenses).toEqual([{ email, license_key: expect.any(String) }]);
    expect((await waitForEmail(email)).HTML).toContain(licenses[0].license_key);
    expect(await searchMessages(email)).toHaveLength(1);
    const sent = dispatch.mock.calls.filter(([target]) => target.id === endpoint);
    expect(sent).toHaveLength(1);
    expect(sent[0][2]).toMatchObject({ event: 'purchase.completed', data: { customer: { email }, order: {
      amount: 50000, currency: 'PLN', sessionId: session.id, paymentIntentId: pi.id, netTotal: net, taxTotal: tax,
      taxSnapshotStatus: expectedStatus, salesMode: mode, documentIssuer: managed ? 'link' : 'shop',
      taxLiability: unavailable || partial ? 'review' : managed ? 'stripe' : null,
      presentmentAmount: sample.presentment_details?.presentment_amount ?? null,
      presentmentCurrency: sample.presentment_details ? 'GBP' : null,
    } } });
    expect((await db.from('webhook_logs').select('id').eq('endpoint_id', endpoint)).data).toHaveLength(1);
    if (!user && managed) {
      expect(await receipt(session.id, seller)).toMatchObject({ status: 403, body: { access_granted: false, error_code: 'ACCOUNT_MISMATCH' } });
    }
    if (first === 'verify-intent') expect(await resolvePaymentRefBuyer(pi.id, key)).toMatchObject({ email });
    if (managed) {
      expect(await mutateInvoice(id, 'issue')).toMatchObject({ success: false, errorCode: 'linkDocument' });
      expect(await operateTransfer(db, seller.id, id, { action: 'invoice-issued' })).toMatchObject({ success: false, code: 'not_found' });
      expect(await issueInvoiceForTransaction(id, { client: db, manual: true })).toMatchObject({ success: false, error: 'Link issues the document for this order' });
      await issueInvoiceForTransaction(id, { client: db, retry: true });
      expect(stub.provider.findByExternalKey).not.toHaveBeenCalled();
    }
    expect(stub.provider.issue).toHaveBeenCalledTimes(managed ? 0 : 1);
  } finally {
    await db.from('webhook_endpoints').delete().eq('id', endpoint).throwOnError();
    if (transactionId) await db.from('invoices').delete().eq('transaction_id', transactionId).throwOnError();
    for (const table of ['issued_licenses', 'guest_purchases', 'user_product_access','payment_line_items','payment_transactions']) {
      await db.from(table).delete().eq('product_id', product).throwOnError();
    }
    await db.from('products').delete().eq('id', product).throwOnError();
    await db.from('seller_license_keys').delete().eq('seller_id', seller.id).throwOnError();
    await db.from('admin_users').delete().eq('user_id', seller.id).throwOnError();
    await db.auth.admin.deleteUser(seller.id);
    await deleteAuthUserByEmail(db, email);
    if (email !== linkEmail) await deleteAuthUserByEmail(db, linkEmail);
  }
});

// Restrict both cron scans to this fixture before the worker applies its limits.
it.each(['managed','direct',null])('recovers only seller invoices for %s orders', async sales_mode => {
  const product = crypto.randomUUID(), id = crypto.randomUUID();
  const client = createClient<import('@/types/database').Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { fetch: (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname.endsWith('/invoices')) url.searchParams.set('transaction_id', 'eq.' + id);
      return fetch(url, init);
    } },
  });
  vi.spyOn(adminClients, 'createAdminClient').mockReturnValue(client);
  try {
    await db.from('products').insert({ id: product, name: 'Invoice', slug: product, price: 500, currency: 'PLN' }).throwOnError();
    await db.from('payment_transactions').insert({ id, product_id: product, session_id: 'cs_test_' + id.replaceAll('-',''),
      customer_email: id + '@example.com', amount: 50000, currency: 'PLN', status: 'completed', sales_mode }).throwOnError();
    await db.from('payment_line_items').insert({ transaction_id: id, product_id: product, product_name: 'Invoice',
      item_type: 'main_product', quantity: 1, unit_price: 500, total_price: 500, currency: 'PLN' }).throwOnError();
    await db.from('invoices').insert({ transaction_id: id, provider: 'fakturownia', provider_domain: 'test',
      status: 'failed', external_key: id, updated_at: new Date(0).toISOString() }).throwOnError();
    const count = sales_mode === 'managed' ? 0 : 1;
    expect(await retryInvoices()).toEqual({ processed: count, errors: 0 });
    expect(stub.provider.issue).toHaveBeenCalledTimes(count);
    const viewUrl = 'https://localhost/document';
    await db.from('invoices').update({ status: 'issued', number: '1', view_url: viewUrl }).eq('transaction_id', id).throwOnError();
    expect(await issuedInvoice(id, db)).toEqual(count ? { number: '1', viewUrl } : null);
    stub.provider.markPaid.mockResolvedValue({ success: true });
    expect(await retryInvoices()).toEqual({ processed: count, errors: 0 });
    expect(stub.provider.markPaid).toHaveBeenCalledTimes(count);
    if (!count) expect(stub.provider.findByExternalKey).not.toHaveBeenCalled();
  } finally {
    await db.from('invoices').delete().eq('transaction_id', id).throwOnError();
    await db.from('payment_line_items').delete().eq('transaction_id', id).throwOnError();
    await db.from('payment_transactions').delete().eq('id', id).throwOnError();
    await db.from('products').delete().eq('id', product).throwOnError();
  }
});
