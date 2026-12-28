/** A guest's checkout shows the add-ons and their consent text: read with the guest's real database rights. */
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, expect, it, vi } from 'vitest';

const url = process.env.SUPABASE_URL!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options) }));

import { GET } from '@/app/api/order-bumps/route';

const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const ids: string[] = [];
const product = async (extra: Record<string, unknown> = {}) => {
  const { data, error } = await db.from('products').insert({ name: 'Consent', slug: `consent-guest-${crypto.randomUUID()}`, price: 10, currency: 'PLN', is_active: true, ...extra }).select('id').single();
  if (error) throw error;
  ids.push(data.id);
  return data.id as string;
};
afterAll(async () => { await db.from('order_bumps').delete().in('main_product_id', ids); await db.from('products').delete().in('id', ids); });

it('gives a guest the add-ons with the consent they require', async () => {
  const consent = { delivery_consent_required: true, delivery_consent_text_pl: 'Od razu.', delivery_consent_text_en: 'Right away.' };
  const [main, addon] = [await product(), await product(consent)];
  const { error } = await db.from('order_bumps').insert({ main_product_id: main, bump_product_id: addon, bump_title: 'Pack', is_active: true });
  expect(error).toBeNull();
  const response = await GET(new NextRequest(`http://localhost/api/order-bumps?productId=${main}`));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject([{ bump_product_id: addon, ...consent }]);
});
