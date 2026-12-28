/** A Stripe tax rate is created once and remembered by a guest checkout. REQUIRES: Supabase. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminClient } from '@/lib/supabase/admin';

const h = vi.hoisted(() => ({ rates: new Map<string, { id: string; active: boolean; percentage: number; inclusive: boolean }>(), created: 0, failWrite: false }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock('@/lib/supabase/admin', async original => {
  const real = await original<typeof import('@/lib/supabase/admin')>();
  return { ...real, createAdminClient: () => h.failWrite ? { from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'down' } }) }) }) } : real.createAdminClient() };
});
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({ taxRates: {
  create: async (p: { percentage: number; inclusive: boolean }) => { const rate = { id: `txr_load_${++h.created}`, active: true, ...p }; h.rates.set(rate.id, rate); return rate; },
  retrieve: async (id: string) => h.rates.get(id),
} }) }));
import { getOrCreateStripeTaxRate } from '@/lib/stripe/tax-rate-manager';

let before: { id: string; stripe_tax_rate_cache: unknown };
const stored = async () => (await createAdminClient().from('shop_config').select('stripe_tax_rate_cache').single()).data!.stripe_tax_rate_cache as Record<string, string>;
const rate = (percentage: number) => getOrCreateStripeTaxRate({ percentage, inclusive: true });
const restore = async () => { await createAdminClient().from('shop_config').update({ stripe_tax_rate_cache: before.stripe_tax_rate_cache as never }).eq('id', before.id); };

beforeAll(async () => { before = (await createAdminClient().from('shop_config').select('id,stripe_tax_rate_cache').single()).data!; });
beforeEach(() => { h.rates.clear(); h.created = 0; h.failWrite = false; });
afterEach(async () => { h.failWrite = false; await restore(); });
afterAll(restore);

describe('Stripe tax rate cache', () => {
  it('creates one rate for two guest purchases', async () => {
    const first = await rate(17.37);
    expect(await rate(17.37)).toBe(first);
    expect(h.created).toBe(1);
    expect((await stored())['17.37_inclusive']).toBe(first);
  });

  it('remembers two rates, also when resolved together', async () => {
    const [a, b] = await Promise.all([rate(17.37), rate(8.13)]);
    expect(await stored()).toMatchObject({ '17.37_inclusive': a, '8.13_inclusive': b });
  });

  it('replaces a rate the seller archived', async () => {
    const first = await rate(17.37);
    h.rates.get(first)!.active = false;
    const second = await rate(17.37);
    expect(second).not.toBe(first);
    expect((await stored())['17.37_inclusive']).toBe(second);
  });

  it('lets the purchase through and logs when the cache cannot be written', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.failWrite = true;
    expect(await rate(17.37)).toBe('txr_load_1');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[tax-rate]'), 'down');
    log.mockRestore();
  });
});
