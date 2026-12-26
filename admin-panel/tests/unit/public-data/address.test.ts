/** The after-purchase address is known to the buyer only. Real database, real RLS. */
import { db, session, tag, cleanup, makeAdmin, makeKey, call } from '../api-key-scopes/shop';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GET as accessRoute } from '@/app/api/public/products/[slug]/access/route';
import { GET as apiProduct } from '@/app/api/v1/products/[id]/route';
import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';

vi.mock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async () => (key: string) => key }));
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`NEXT_REDIRECT:${path}`); } }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView', () => ({ default: () => null }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));

const url = process.env.SUPABASE_URL!, anonKey = process.env.SUPABASE_ANON_KEY!;
const ADDRESS = '/thank-you-private';
let free: { id: string; slug: string }, paid: { id: string; slug: string };
let guest: SupabaseClient, buyer: SupabaseClient, stranger: SupabaseClient, admin: SupabaseClient;
let adminUser: Awaited<ReturnType<typeof makeAdmin>>;

async function signedIn(email: string, password: string) {
  const client = createClient(url, anonKey, { auth: { persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return client;
}
async function account(id?: string) {
  const service = await db(), password = `Pw-${tag()}-9x!`;
  if (id) {
    const { data } = await service.auth.admin.updateUserById(id, { password });
    return signedIn(data.user!.email!, password);
  }
  const email = `public-data-${tag()}@example.com`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  cleanup(async () => { await service.auth.admin.deleteUser(data.user.id); });
  return signedIn(email, password);
}
async function product(price: number) {
  const service = await db(), slug = `public-data-${tag()}`;
  const { data, error } = await service.from('products').insert({ name: slug, slug, price, currency: 'USD', is_active: true, success_redirect_url: ADDRESS }).select('id, slug').single();
  if (error) throw error;
  cleanup(async () => { await service.from('user_product_access').delete().eq('product_id', data.id); await service.from('products').delete().eq('id', data.id); });
  return data;
}

beforeAll(async () => {
  free = await product(0); paid = await product(20);
  guest = createClient(url, anonKey, { auth: { persistSession: false } });
  adminUser = await makeAdmin();
  admin = await account(adminUser.userId);
  buyer = await account(); stranger = await account();
  const userId = (await buyer.auth.getUser()).data.user!.id;
  const { error } = await (await db()).from('user_product_access').insert({ user_id: userId, product_id: paid.id });
  if (error) throw error;
});

async function access(client: SupabaseClient, slug: string) {
  session.client = client;
  try {
    const response = await accessRoute(new NextRequest(`http://localhost/api/public/products/${slug}/access`), { params: Promise.resolve({ slug }) });
    return await response.json();
  } finally { session.client = null; }
}

describe('the after-purchase address', () => {
  it.each(['success_redirect_url', 'pass_params_to_redirect'])('is not readable over PostgREST: %s', async column => {
    for (const client of [guest, buyer, admin]) {
      const { error } = await client.from('products').select(`slug, ${column}`).eq('id', paid.id);
      expect(error?.code).toBe('42501');
    }
  });
  it('reaches a buyer who holds access', async () => {
    expect(await access(buyer, paid.slug)).toMatchObject({ hasAccess: true, redirectUrl: ADDRESS });
  });
  it('is not given to a signed-in visitor without access', async () => {
    const body = await access(stranger, paid.slug);
    expect(body.hasAccess).toBe(false);
    expect(JSON.stringify(body)).not.toContain(ADDRESS);
  });
  it('reaches the administrator testing the funnel without access', async () => {
    expect(await access(admin, paid.slug)).toMatchObject({ hasAccess: false, redirectUrl: ADDRESS });
  });
  it('still reaches an API key', async () => {
    const { key } = await makeKey(adminUser.adminId, ['products:read']);
    expect((await call(apiProduct, key, { id: paid.id })).body.data.success_redirect_url).toBe(ADDRESS);
  });
  it('still sends a free product claim to the configured address', async () => {
    session.client = stranger;
    try {
      const page = await PaymentStatusPage({ params: Promise.resolve({ locale: 'en', slug: free.slug }), searchParams: Promise.resolve({}) });
      // The first visit without access goes back to the product page.
      expect(page).toBeUndefined();
    } catch (error) {
      expect(String(error)).toContain(`NEXT_REDIRECT:/en/p/${free.slug}`);
    }
    const userId = (await stranger.auth.getUser()).data.user!.id;
    await (await db()).from('user_product_access').insert({ user_id: userId, product_id: free.id });
    try {
      const page = await PaymentStatusPage({ params: Promise.resolve({ locale: 'en', slug: free.slug }), searchParams: Promise.resolve({}) });
      expect(page.props.redirectUrl).toContain(ADDRESS);
      expect(page.props.product).not.toHaveProperty('success_redirect_url');
    } finally { session.client = null; }
  });
});
