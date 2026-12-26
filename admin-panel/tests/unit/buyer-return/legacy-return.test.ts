/**
 * The old return address assumes nothing about its parameters, and reads the product from the database
 * without calling itself over HTTP.
 * REQUIRES: Supabase running locally.
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import PaymentSuccessPage from '@/app/payment/success/page';

vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en' }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [] }), headers: async () => new Headers() }));

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const slug = `br-legacy-${crypto.randomUUID()}`;
let id = '';
beforeAll(async () => { id = (await db.from('products').insert({ name: 'Legacy', slug, price: 10, currency: 'PLN', is_active: true }).select('id').single()).data!.id; });
afterAll(async () => { await db.from('products').delete().eq('id', id); });

const visit = (params: Record<string, string | string[]>) => PaymentSuccessPage({ searchParams: Promise.resolve(params as never) })
  .then(() => '', (error: Error) => error.message);
const paid = { payment_intent: 'pi_test_1', redirect_status: 'succeeded' };

describe('old return address', () => {
  it('leads a return with a real product_id to that product, without an HTTP request', async () => {
    const real = globalThis.fetch;
    const own = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      if (String(input).includes('/api/products/')) throw new Error('self request');
      return real(input, init);
    });
    expect(await visit({ ...paid, product_id: id })).toBe(`REDIRECT /en/p/${slug}/payment-status?payment_intent=pi_test_1`);
    expect(own.mock.calls.filter(c => String(c[0]).includes('/api/'))).toEqual([]);
    own.mockRestore();
  });

  it.each([
    { session_id: 'cs_test_1', product: 'a\nb' },
    { session_id: 'cs_test_1', product: ['a', 'b'] },
    { product: 'a b' },
    { ...paid, product: '../x' },
    { session_id: 'cs_test_1', product: slug, success_url: ['/a', '/b'], redirect_status: 'succeeded' },
    { ...paid, product_id: ['x', 'y'] },
  ])('goes to the shop home for %j', async params => expect(await visit(params)).toBe('REDIRECT /en'));
});
