/**
 * #175: a product with a waitlist takes signups before its sale starts and after it ends. The product
 * stays invisible to guests everywhere else (the visitor's own read, as storefront and API use it).
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', async () => {
  const { createClient: create } = await import('@supabase/supabase-js');
  const anon = () => create(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  return { createClient: async () => anon(), createPublicClient: anon };
});
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, getRateLimitIdentifier: async () => 'ip:203.0.113.9' }));
vi.mock('@/lib/security/identity-rate-limit', () => ({ checkIdentityRateLimit: async () => true }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/maintenance/guard', () => ({ isMaintenanceActive: async () => false, maintenanceErrorBody: () => ({}) }));
vi.mock('@/lib/services/webhook-service', () => ({ WebhookService: { trigger: async () => undefined } }));

import { POST } from '@/app/api/waitlist/signup/route';
import { createPublicClient } from '@/lib/supabase/server';
import { findWaitlistProduct } from '@/lib/products/waitlist-product';

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const service = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
const states = {
  notStarted: { available_from: day(2), available_until: null },
  ended: { available_from: day(-5), available_until: day(-1) },
  open: { available_from: day(-1), available_until: day(1) },
};
const ids: Record<string, { id: string; slug: string }> = {};

beforeAll(async () => {
  for (const [state, window] of Object.entries(states)) {
    for (const waitlist of [true, false]) {
      const slug = `wl-${state.toLowerCase()}-${waitlist}-${stamp}`;
      const { data, error } = await service.from('products').insert({ name: slug, slug, price: 20, currency: 'PLN',
        is_active: true, enable_waitlist: waitlist, ...window }).select('id, slug').single();
      if (error) throw error;
      ids[`${state}-${waitlist}`] = data;
    }
  }
});
afterAll(async () => { await service.from('products').delete().in('id', Object.values(ids).map(p => p.id)); });

const signup = async (key: string) => (await POST(new Request('http://localhost/api/waitlist/signup', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ productId: ids[key].id, email: `wl-${stamp}@example.com`, captchaToken: 'x' }),
}))).status;

describe('waitlist of an active product outside its sale window', () => {
  it.each(['notStarted', 'ended'])('takes a guest signup when %s, only with a waitlist', async state => {
    expect(await signup(`${state}-true`)).toBe(200);
    expect(await signup(`${state}-false`)).toBe(404);
  });
  it.each(['notStarted', 'ended'])('gives the pages the %s product, and only that way', async state => {
    const { data } = await (createPublicClient()).from('products').select('id').eq('slug', ids[`${state}-true`].slug);
    expect(data).toEqual([]);
    expect(await findWaitlistProduct({ slug: ids[`${state}-true`].slug })).toMatchObject({ id: ids[`${state}-true`].id });
    expect(await findWaitlistProduct({ slug: ids[`${state}-false`].slug })).toBeNull();
  });
  it('is not used inside the window or for an archived product', async () => {
    expect(await findWaitlistProduct({ slug: ids['open-true'].slug })).toBeNull();
    const archived = await service.from('products').update({ archived_at: new Date().toISOString(), is_active: false }).eq('id', ids['ended-true'].id).select('id').single();
    expect(archived.error).toBeNull();
    expect(await findWaitlistProduct({ slug: ids['ended-true'].slug })).toBeNull();
  });
});
