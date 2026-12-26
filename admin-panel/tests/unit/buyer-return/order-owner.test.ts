/**
 * Order data reaches a profile only from the owner's own, newer order, and a signed-in caller who is
 * not the proven owner of an order gets no more of it than an anonymous one.
 * REQUIRES: Supabase running locally.
 */
import { account, h, product, sql } from '../refund-state/shop';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { verifyPaymentIntent, verifyPaymentSession } from '@/lib/payment/verify-payment';
import { POST } from '@/app/api/verify-payment/route';

const caller = vi.hoisted(() => ({ user: null as null | { id: string; email?: string } }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: caller.user }, error: null }) } }) }));

const emails: string[] = [];
afterAll(() => { if (emails.length) sql(`DELETE FROM auth.users WHERE email IN (${emails.map(e => `'${e}'`).join(',')});`); });

async function buyer() {
  const email = `br-${randomUUID()}@example.com`;
  emails.push(email);
  return { id: await account(email), email };
}
const company = (user_id: string, product_id: string) => ({ product_id, user_id, needs_invoice: 'true', first_name: 'Ola', last_name: 'Nowak',
  full_name: 'Ola Nowak', company_name: 'Order Company', nip: '1234563218', address: 'Order Street 1', city: 'Lodz', postal_code: '90-001', country: 'PL' });
const profile = (id: string) => sql(`SELECT coalesce(company_name,'')||'|'||coalesce(address_line1,'') FROM public.profiles WHERE id='${id}';`);

/** A paid order held by Stripe only, as the page sees it before the webhook. */
function paid(email: string | null, metadata: Record<string, string>, status: 'complete' | 'open' = 'complete') {
  const id = randomUUID().replaceAll('-', ''), created = Math.floor(Date.now() / 1000) + 1;
  const session = { id: `cs_test_${id}`, status, payment_status: status === 'complete' ? 'paid' : 'unpaid', mode: 'payment', created, metadata,
    customer_details: email ? { email } : null, amount_total: 10000, amount_subtotal: 10000, currency: 'pln', payment_intent: `pi_${id}` };
  const intent = { id: `pi_${id}`, status: 'succeeded', created, metadata, receipt_email: email, amount: 10000, currency: 'pln' };
  h.stripe = { checkout: { sessions: { retrieve: async () => session, list: async () => ({ data: [] }), listLineItems: async () => ({ data: [] }) } },
    paymentIntents: { retrieve: async () => intent, update: async () => intent } };
  return { session: session.id, intent: intent.id };
}
const paths = { 'Checkout Session': (o: ReturnType<typeof paid>, u: never) => verifyPaymentSession(o.session, u),
  PaymentIntent: (o: ReturnType<typeof paid>, u: never) => verifyPaymentIntent(o.intent, u) } as const;

describe.each(Object.entries(paths))('profile after a purchase (%s)', (_name, verify) => {
  it('takes the invoice data of the signed-in buyer who placed the order', async () => {
    const user = await buyer();
    const result = await verify(paid(user.email, company(user.id, product('Owner order'))), user as never);
    expect(result.access_granted).toBe(true);
    expect(profile(user.id)).toBe('Order Company|Order Street 1');
  });

  it('keeps what the buyer changed after placing the order', async () => {
    const user = await buyer();
    const order = paid(user.email, company(user.id, product('Old receipt')));
    await new Promise(resolve => setTimeout(resolve, 1200));
    sql(`UPDATE public.profiles SET company_name='Newer Company', address_line1='Newer Street 2' WHERE id='${user.id}';`);
    await verify(order, user as never);
    expect(profile(user.id)).toBe('Newer Company|Newer Street 2');
  });

  it('takes nothing from a guest order placed with the address of the caller', async () => {
    const user = await buyer();
    const result = await verify(paid(user.email, company('', product('Guest order'))), user as never);
    expect(result.error_code).toBeUndefined();
    expect(profile(user.id)).toBe('|');
  });
});

/** The order as the webhook leaves it, then the buyer's first visit to the page. */
function stored(user: { id: string; email: string }, placedBy: string) {
  const productId = product('Webhook first');
  const order = paid(user.email, { product_id: productId, user_id: placedBy });
  const buyer = { needs_invoice: true, company_name: 'Stored Company', address: 'Stored Street 3', nip: '1234563218', city: 'Lodz', postal_code: '90-001' };
  sql(`INSERT INTO public.payment_transactions(product_id,user_id,customer_email,session_id,amount,currency,status,order_details)
    VALUES('${productId}','${user.id}','${user.email}','${order.session}',10000,'PLN','completed','${JSON.stringify({ buyer })}');`);
  return order;
}

describe('profile when the webhook stored the order before the buyer came back', () => {
  const open = (order: ReturnType<typeof paid>, user: unknown) => verifyPaymentSession(order.session, user as never);

  it('takes the invoice data of the buyer who placed the order, once', async () => {
    const user = await buyer();
    const order = stored(user, user.id);
    await open(order, user);
    expect(profile(user.id)).toBe('Stored Company|Stored Street 3');
    await new Promise(resolve => setTimeout(resolve, 1200));
    sql(`UPDATE public.profiles SET company_name='Newer Company' WHERE id='${user.id}';`);
    await open(order, user);
    expect(profile(user.id)).toBe('Newer Company|Stored Street 3');
  });

  it('keeps what the buyer changed after placing the order', async () => {
    const user = await buyer();
    const order = stored(user, user.id);
    await new Promise(resolve => setTimeout(resolve, 1200));
    sql(`UPDATE public.profiles SET company_name='Newer Company' WHERE id='${user.id}';`);
    await open(order, user);
    expect(profile(user.id)).toBe('Newer Company|');
  });

  // Placed without signing in: it carries the account of the address, and has its own confirmed way.
  it('takes nothing from a guest order of this address', async () => {
    const user = await buyer();
    await open(stored(user, ''), user);
    expect(profile(user.id)).toBe('|');
  });
});

describe('a guest order and a signed-in caller without an address', () => {
  it.each(Object.entries(paths))('is refused (%s, first visit and stored order)', async (_name, verify) => {
    const owner = `br-${randomUUID()}@example.com`;
    emails.push(owner);
    const order = paid(owner, company('', product('Foreign order')));
    const stranger = { id: (await buyer()).id } as never;
    expect((await verify(order, stranger)).error_code).toBe('ACCOUNT_MISMATCH');
    await verify(order, null as never);
    expect((await verify(order, stranger)).error_code).toBe('ACCOUNT_MISMATCH');
  });
});

describe('/api/verify-payment for a signed-in caller', () => {
  const ask = async (session_id: string) => (await POST(new NextRequest('http://localhost/api/verify-payment', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id }) }))).json();

  it('tells the state of another open session without its buyer data', async () => {
    caller.user = await buyer();
    const body = await ask(paid(null, company('', product('Open order')), 'open').session);
    expect(body.status).toBe('open');
    expect(body).not.toHaveProperty('metadata');
  });

  it('gives the full result to the recorded owner, also from the stored order', async () => {
    const user = await buyer();
    caller.user = user;
    const order = paid(`other-${user.email}`, company(user.id, product('Own order')));
    emails.push(`other-${user.email}`);
    expect((await ask(order.session)).amount_total).toBe(10000);
    expect((await ask(order.session)).amount_total).toBe(10000);
  });

  it('gives the full result to the signed-in address of a guest order', async () => {
    const user = await buyer();
    caller.user = user;
    expect((await ask(paid(user.email, company('', product('Guest of mine'))).session)).customer_email).toBe(user.email);
  });
});

