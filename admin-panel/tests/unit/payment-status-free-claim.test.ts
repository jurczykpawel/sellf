/**
 * The payment status page opened without a payment shows access the visitor holds and gives none.
 * @see src/app/[locale]/p/[slug]/payment-status/page.tsx
 */
import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ userId: '', email: '' }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', async () => {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return { createClient: async () => {
    const db = createAdminClient();
    db.auth.getUser = vi.fn().mockResolvedValue({ data: { user: { id: state.userId, email: state.email } }, error: null });
    return db;
  } };
});
vi.mock('@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView', () => ({ default: () => null }));

import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';

it('sends a visitor without access to the product page and shows access that is held', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const slug = `status-free-${crypto.randomUUID()}`;
  state.email = `status-free-${crypto.randomUUID()}@example.com`;
  const user = await db.auth.admin.createUser({ email: state.email, email_confirm: true });
  state.userId = user.data.user!.id;
  const product = await db.from('products').insert({ name: 'Free', slug, price: 0, currency: 'PLN', is_active: true }).select('id').single();
  const open = () => PaymentStatusPage({ params: Promise.resolve({ locale: 'pl', slug }), searchParams: Promise.resolve({}) });
  const access = () => db.from('user_product_access').select('id').eq('user_id', state.userId).eq('product_id', product.data!.id);
  try {
    await expect(open()).rejects.toThrow(`redirect:/pl/p/${slug}`);
    expect((await access()).data).toEqual([]);
    await db.from('user_product_access').insert({ user_id: state.userId, product_id: product.data!.id });
    expect((await open()).props).toMatchObject({ paymentStatus: 'completed', accessGranted: true });
  } finally {
    await db.from('user_product_access').delete().eq('product_id', product.data!.id);
    await db.from('products').delete().eq('id', product.data!.id);
    await db.auth.admin.deleteUser(state.userId);
  }
});
