/**
 * Drives the real checkout routes against the local database. Only Stripe and the request
 * headers are simulated; every fixture has its own slug, code and address.
 * @see tests/unit/holds/
 */
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';

// The routes accept the app's own origin only, so follow the address the run is configured with.
export const ORIGIN = process.env.SITE_URL || 'http://localhost:3777';
export const run = crypto.randomUUID().slice(0, 8);
export const visitor = { ip: '10.0.0.1' };
export const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
export const anonClient = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
export const network = () => `10.${[0, 1, 2].map(() => Math.floor(Math.random() * 256)).join('.')}`;
export const mail = (name: string) => `${name}-${run}-${Math.random().toString(36).slice(2, 7)}@example.com`;

type Session = { id: string; client_secret: string; status: string; mode: string; ui_mode: string; expires_at: number; metadata: Record<string, string>; locale: string; livemode: boolean; payment_intent: null; customer: null; customer_email: string | null; amount_subtotal: number };
export const sessions = new Map<string, Session>();
const subtotal = (items: Array<{ quantity?: number; price_data?: { unit_amount?: number } }>) => items.reduce((sum, i) => sum + (i.price_data?.unit_amount ?? 0) * (i.quantity ?? 1), 0);
export const stripe = {
  paymentIntents: { retrieve: async (id: string) => ({ id, status: 'requires_action' }) },
  checkout: { sessions: {
    create: async (params: any) => {
      const id = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
      const session: Session = { id, client_secret: `${id}_secret_x`, status: 'open', mode: params.mode, ui_mode: params.ui_mode, locale: params.locale,
        expires_at: params.expires_at ?? Math.floor(Date.now() / 1000) + 86400, metadata: params.metadata ?? {}, livemode: false, payment_intent: null, customer: null, customer_email: params.customer_email ?? null,
        amount_subtotal: subtotal(params.line_items) };
      sessions.set(id, session);
      return session;
    },
    retrieve: async (id: string) => sessions.get(id),
    expire: async (id: string) => { sessions.get(id)!.status = 'expired'; return sessions.get(id); },
    update: async (id: string, params: any) => Object.assign(sessions.get(id)!, params.metadata && { metadata: { ...sessions.get(id)!.metadata, ...params.metadata } }, params.line_items && { amount_subtotal: subtotal(params.line_items) }),
  } },
};

export async function product(values: Record<string, unknown> = {}) {
  const { data, error } = await db.from('products').insert({ name: 'Held course', slug: `held-${run}-${crypto.randomUUID().slice(0, 8)}`, price: 100, currency: 'PLN', is_active: true, vat_exempt: true, ...values }).select().single();
  if (error) throw error;
  return data;
}

export async function coupon(productId: string, values: Record<string, unknown> = {}) {
  const { data, error } = await db.from('coupons').insert({ code: `HOLD${crypto.randomUUID().slice(0, 8).toUpperCase()}`, discount_type: 'percentage', discount_value: 50,
    allowed_product_ids: [productId], usage_limit_global: 1, usage_limit_per_user: 1, ...values }).select().single();
  if (error) throw error;
  return data;
}

export const holds = async (column: 'coupon_id' | 'product_id', id: string) =>
  (await db.from('coupon_reservations').select('*').eq(column, id).gt('expires_at', new Date().toISOString())).data ?? [];

function request(path: string, body: unknown) {
  return new NextRequest(`${ORIGIN}${path}`, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-forwarded-for': visitor.ip } });
}
async function call(route: (r: NextRequest) => Promise<Response>, path: string, body: unknown) {
  const response = await route(request(path, body));
  return { status: response.status, body: await response.json() };
}

export async function openCheckout(body: Record<string, unknown>) {
  const { POST } = await import('@/app/api/create-payment-intent/route');
  return call(POST, '/api/create-payment-intent', body);
}

export async function pay(opened: { body: any }, productId: string, email: string, extra: Record<string, unknown> = {}) {
  const { POST } = await import('@/app/api/update-payment-metadata/route');
  return call(POST, '/api/update-payment-metadata', { clientSecret: opened.body.clientSecret, bindingToken: opened.body.bindingToken, productId, email, firstName: 'Ann', lastName: 'Buyer', ...extra });
}

export async function embed(body: Record<string, unknown>) {
  const { POST } = await import('@/app/api/embed/checkout-session/route');
  return call(POST, '/api/embed/checkout-session', body);
}

export async function transfer(body: Record<string, unknown>) {
  const { POST } = await import('@/app/api/orders/bank-transfer/route');
  return call(POST, '/api/orders/bank-transfer', { moduleValues: { buyer: { type: 'person', first_name: 'Ann', last_name: 'Buyer' } }, captchaToken: 'solved', ...body });
}

/** The webhook's completion call for a session opened above. */
export async function complete(sessionId: string, email: string, currency = 'PLN') {
  const session = sessions.get(sessionId)!;
  const { data, error } = await db.rpc('process_stripe_payment_completion_with_bump', {
    session_id_param: sessionId, product_id_param: session.metadata.product_id, customer_email_param: email,
    amount_total: session.amount_subtotal, currency_param: currency, stripe_payment_intent_id: `pi_${sessionId.slice(8)}`,
    coupon_id_param: session.metadata.coupon_id || undefined, allow_inactive_product_param: true,
  });
  if (error) throw error;
  return data as { success: boolean; reconciliation_reason?: string };
}

export const orderOf = async (sessionId: string) => (await db.from('payment_transactions').select('*').eq('session_id', sessionId).single()).data!;
