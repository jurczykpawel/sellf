/** A buyer's product page reads the content 60 times a minute; past that the browser fetches it. REQUIRES: Supabase. */
import { randomUUID } from 'node:crypto';
import { createClient as createSupabase, type SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAdminClient } from '@/lib/supabase/admin';
import { awayFromMinuteEnd, forgetUsage, newVisitor, visitor } from './visitor';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': visitor.ip }), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('notFound'); }, redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock('@/lib/supabase/server', async original => ({ ...await original<typeof import('@/lib/supabase/server')>(), createClient: async () => session.client }));
vi.mock('@/lib/license/public-snapshot', () => ({ checkPublicFeature: async () => false }));
vi.mock('@/app/[locale]/p/[slug]/components/ProductView', () => ({ default: () => null }));
vi.mock('@/components/ProductPurchasePage', () => ({ default: () => null }));
import ProductPage from '@/app/[locale]/p/[slug]/page';
import { GET as content } from '@/app/api/public/products/[slug]/content/route';

const db = createAdminClient();
const run = randomUUID().slice(0, 8);
const email = `load-${run}@example.com`;
const items = { content_items: [{ id: 'i1', type: 'download_link', title: 'Plik', order: 1, is_active: true, config: { url: 'https://example.com/a.zip' } }] };
let userId = '';
const ids: string[] = [];
const checked = async <T>(call: PromiseLike<{ data: T; error: { message: string } | null }>) => {
  const { data, error } = await call;
  if (error) throw new Error(error.message);
  return data;
};

async function product(kind: string, extra: object = {}, access: object | null = {}) {
  const row = await checked(db.from('products').insert({ name: `${kind} ${run}`, slug: `${kind}-${run}`, description: 'd', price: 10, content_config: items, ...extra }).select('id,slug').single()) as { id: string; slug: string };
  ids.push(row.id);
  if (access) await checked(db.from('user_product_access').insert({ user_id: userId, product_id: row.id, ...access }));
  return row;
}

beforeAll(async () => {
  const password = `Password-${run}!`;
  userId = (await checked(db.auth.admin.createUser({ email, password, email_confirm: true }))).user!.id;
  const client: SupabaseClient = createSupabase(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await checked(client.auth.signInWithPassword({ email, password }));
  session.client = client;
  newVisitor();
});
afterEach(async () => { await forgetUsage(`user:${userId}`); await forgetUsage(); });
afterAll(async () => {
  await db.from('issued_licenses').delete().in('product_id', ids);
  await db.from('bundle_items').delete().in('bundle_product_id', ids);
  await db.from('user_product_access').delete().eq('user_id', userId);
  await db.from('products').delete().in('id', ids);
  await db.auth.admin.deleteUser(userId);
});

const page = async (slug: string) => (await ProductPage({ params: Promise.resolve({ slug, locale: 'en' }) }) as ReactElement<Record<string, never>>).props as unknown as {
  outcome: { kind: string }; contentDeferred?: boolean; product: { content_config: object };
  initialSecureData?: { product: { content_config: object } };
};
const browser = async (slug: string) => {
  const res = await content(new NextRequest(`http://shop.example/api/public/products/${slug}/content`), { params: Promise.resolve({ slug }) });
  return { status: res.status, body: await res.json() };
};
const useUp = async (slug: string) => { await awayFromMinuteEnd(30); for (let i = 0; i < 60; i++) await page(slug); };

describe('purchased product page', () => {
  it('delivers an ordinary course at once, and through the browser from the 61st view in a minute', async () => {
    const course = await product('course');
    await awayFromMinuteEnd(30);
    for (let i = 0; i < 60; i++) expect((await page(course.slug)).initialSecureData?.product.content_config).toEqual(items);
    const limited = await page(course.slug);
    expect(limited).toMatchObject({ outcome: { kind: 'render-content' }, contentDeferred: true, product: { content_config: {} } });
    expect(limited.initialSecureData).toBeUndefined();
    expect(await browser(course.slug)).toMatchObject({ status: 200, body: { product: { content_config: items } } });
  }, 120_000);

  it('has a browser path for a redirect product, a bundle and a license', async () => {
    const redirect = await product('redirect', { content_delivery_type: 'redirect', content_config: { redirect_url: 'https://example.com/course' } });
    const part = await product('part');
    const bundle = await product('bundle', { is_bundle: true });
    await checked(db.from('bundle_items').insert({ bundle_product_id: bundle.id, component_product_id: part.id }));
    const licensed = await product('licensed');
    await checked(db.from('issued_licenses').insert({ product_id: licensed.id, user_id: userId, email, order_id: `o-${run}`, kid: 'k', license_key: `key-${run}`, original_seller_id: randomUUID() }));
    await useUp(redirect.slug);
    expect((await page(redirect.slug)).contentDeferred).toBe(true);
    expect((await browser(redirect.slug)).body.product).toMatchObject({ content_delivery_type: 'redirect', content_config: { redirect_url: 'https://example.com/course' } });
    expect((await browser(bundle.slug)).body.bundleComponents).toEqual([expect.objectContaining({ slug: part.slug })]);
    expect((await browser(licensed.slug)).body.license).toMatchObject({ token: `key-${run}` });
  }, 120_000);

  it('gives a disputed order (access ended) no content on either path, limited or not', async () => {
    const disputed = await product('disputed', {}, { access_granted_at: new Date(Date.now() - 86_400_000).toISOString(), access_expires_at: new Date(Date.now() - 1000).toISOString() });
    await awayFromMinuteEnd(30);
    for (let i = 0; i < 61; i++) await page(disputed.slug);
    expect((await page(disputed.slug)).outcome.kind).toBe('render-expired');
    expect((await page(disputed.slug)).contentDeferred).toBeFalsy();
    expect((await browser(disputed.slug)).status).toBe(403);
  }, 120_000);
});
