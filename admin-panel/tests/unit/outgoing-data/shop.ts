/**
 * The real tracking route and database for one order; Meta, the GTM server container, the session and
 * the rate limiter are local stand-ins. `integrations_config` is one row for the whole shop: it is put
 * back after each test. REQUIRES: Supabase running locally.
 */
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeEach, expect, vi } from 'vitest';

const sent = vi.hoisted(() => ({ calls: [] as Array<{ url: string; headers: Record<string, string>; body?: string }>, metaStatus: 200, allowed: true }));
export const outgoing = sent;
vi.mock('undici', async original => ({
  ...await original<typeof import('undici')>(),
  fetch: async (url: string, init: { headers: Record<string, string>; body?: string }) => {
    sent.calls.push({ url, headers: init.headers, body: init.body });
    const meta = url.startsWith('https://graph.facebook.com/');
    return new Response(meta ? JSON.stringify({ events_received: 1 }) : '', { status: meta ? sent.metaStatus : 200 });
  },
}));
vi.mock('@/lib/security/outbound-url', async original => ({ ...await original<object>(), assertSafeOutboundUrl: async () => undefined }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => sent.allowed }));

import { POST } from '@/app/api/tracking/fb-capi/route';

export const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
export const marketing = `sellf_consent_v3=${encodeURIComponent(JSON.stringify({ categories: ['marketing'] }))}`;
const orders: string[] = [];
const products: string[] = [];
let saved: Record<string, unknown>;

beforeEach(async () => {
  sent.calls = []; sent.metaStatus = 200; sent.allowed = true;
  const row = await db.from('integrations_config').select('*').eq('id', 1).single();
  expect(row.error).toBeNull();
  saved = row.data;
  const update = await db.from('integrations_config').update({
    facebook_pixel_id: '1234567890', facebook_capi_token: 'test-token', facebook_capi_token_encrypted: null, facebook_capi_token_iv: null,
    facebook_capi_token_tag: null, fb_capi_enabled: true, facebook_test_event_code: null, conversion_tracking_mode: 'strict',
    gtm_ss_enabled: true, gtm_server_container_url: 'https://sgtm.shop.example', ga4_measurement_id: 'G-TEST1', consent_provider: 'sellf',
  }).eq('id', 1);
  expect(update.error).toBeNull();
});
afterEach(async () => {
  expect((await db.from('integrations_config').update(saved).eq('id', 1)).error).toBeNull();
});
afterAll(async () => {
  await db.from('tracking_logs').delete().in('order_id', orders);
  await db.from('payment_transactions').delete().in('session_id', orders);
  await db.from('products').delete().in('id', products);
});

/** A completed order of its own product, 49 PLN unless told otherwise. */
export async function order(amount = 4900, currency = 'PLN') {
  const slug = `outgoing-${crypto.randomUUID()}`;
  const product = await db.from('products').insert({ name: 'Outgoing', slug, price: 49, currency, is_active: true }).select('id').single();
  expect(product.error).toBeNull();
  products.push(product.data!.id);
  const id = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
  orders.push(id);
  const tx = await db.from('payment_transactions').insert({ session_id: id, product_id: product.data!.id, customer_email: `${slug}@example.com`,
    amount, currency, status: 'completed' });
  expect(tx.error).toBeNull();
  return { id, productId: product.data!.id as string };
}

export function send(body: Record<string, unknown>, options: { origin?: string; cookie?: string } = {}) {
  return POST(new NextRequest('http://localhost:3000/api/tracking/fb-capi', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: options.origin ?? process.env.SITE_URL!, cookie: options.cookie ?? marketing },
    body: JSON.stringify(body),
  }));
}
export const purchase = (orderId: string, extra: Record<string, unknown> = {}) =>
  ({ event_name: 'Purchase', event_id: 'from-the-browser', order_id: orderId, has_consent: true, ...extra });
export const toMeta = () => sent.calls.filter(c => c.url.startsWith('https://graph.facebook.com/')).map(c => JSON.parse(c.body!).data[0]);
export const toGtm = () => sent.calls.filter(c => c.url.startsWith('https://sgtm.shop.example/'))
  .map(c => ({ query: new URL(c.url).searchParams, cookie: c.headers.Cookie }));
