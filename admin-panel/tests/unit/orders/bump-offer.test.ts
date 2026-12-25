/**
 * #166: a countdown on an order bump ends the special price. The server alone decides the price,
 * from the deadline it signed when the add-on was first shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const offers = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ rpc: async () => ({ data: offers.rows, error: null }) }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ in: async () => ({ data: [], error: null }) }) }) }) }));

import { GET } from '@/app/api/order-bumps/route';
import { loadCheckoutBumps } from '@/lib/orders/checkout-order';
import { bumpOfferCookie } from '@/lib/orders/bump-offer';

const MAIN = 'a0000000-0000-4000-8000-000000000001';
const TIMED = 'b0000000-0000-4000-8000-000000000001';
const row = (over: Record<string, unknown> = {}) => ({
  bump_id: TIMED, bump_product_id: 'p-timed', bump_price: 49, original_price: 79, bump_currency: 'PLN',
  bump_access_duration: null, urgency_duration_minutes: 30, ...over,
});
const db = () => ({
  rpc: async () => ({ data: offers.rows, error: null }),
  from: () => ({ select: () => ({ in: async () => ({ data: [{ id: 'p-timed', currency: 'PLN' }], error: null }) }) }),
}) as never;
const show = async (cookie?: string) => {
  const res = await GET(new NextRequest(`https://shop.test/api/order-bumps?productId=${MAIN}`,
    cookie ? { headers: { cookie } } : undefined));
  const [bump] = await res.json();
  return { bump, cookie: res.cookies.get(`sf_bump_offer_${TIMED}`)?.value };
};
const pay = async (value?: string) => {
  const [bump] = await loadCheckoutBumps(db(), { id: MAIN, currency: 'PLN' }, ['p-timed'],
    value === undefined ? undefined : id => (id === TIMED ? value : undefined));
  return bump;
};

describe('order bump special price with a countdown', () => {
  beforeEach(() => {
    vi.stubEnv('CHECKOUT_BINDING_SECRET', 'test-binding-secret-0123456789');
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T12:00:00Z') });
    offers.rows = [row()];
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it('starts at the first showing and a reload does not move it', async () => {
    const first = await show();
    expect(first.bump).toMatchObject({ bump_price: 49, offer_seconds_left: 1800 });
    vi.setSystemTime(new Date('2026-12-25T12:10:00Z'));
    const second = await show(`${bumpOfferCookie(TIMED)}=${first.cookie}`);
    expect(second.bump).toMatchObject({ bump_price: 49, offer_seconds_left: 1200 });
    expect(second.cookie).toBeUndefined();
  });

  it('shows the regular price and no countdown after the deadline, also after a reload', async () => {
    const { cookie } = await show();
    vi.setSystemTime(new Date('2026-12-25T12:30:01Z'));
    const later = await show(`${bumpOfferCookie(TIMED)}=${cookie}`);
    expect(later.bump).toMatchObject({ bump_price: 79, urgency_duration_minutes: null });
    expect(later.bump.offer_seconds_left).toBeUndefined();
    expect(later.cookie).toBeUndefined();
  });

  it('charges the special price only with an unexpired signed deadline', async () => {
    const { cookie } = await show();
    expect(await pay(cookie)).toMatchObject({ price: 49, offerEnded: false });
    expect(await pay()).toMatchObject({ price: 79, offerEnded: true });
    const [deadline, mac] = cookie!.split('.');
    expect(await pay(`${Number(deadline) + 3600}.${mac}`)).toMatchObject({ price: 79, offerEnded: true });
    vi.setSystemTime(new Date('2026-12-25T12:30:01Z'));
    expect(await pay(cookie)).toMatchObject({ price: 79, offerEnded: true });
  });

  it('leaves an add-on without a countdown or without a special price as it was', async () => {
    offers.rows = [row({ urgency_duration_minutes: null })];
    expect(await pay()).toMatchObject({ price: 49, offerEnded: false });
    offers.rows = [row({ bump_price: 79 })];
    expect(await pay()).toMatchObject({ price: 79, offerEnded: false });
    const shown = await show();
    expect(shown.bump).toMatchObject({ bump_price: 79, urgency_duration_minutes: null });
    expect(shown.cookie).toBeUndefined();
  });
});
