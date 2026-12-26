/** An add-on lasts as long as it was sold for: for the buyer, each participant and a free cart. */
import '../holds/mocks';
import { describe, expect, it, vi } from 'vitest';
import { coupon, db, mail, network, openCheckout, pay, visitor } from '../../helpers/shop-checkout';
import { account, buyerValues, bump, days, item, people, profileOf, settle, sql } from './shop';

vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));

/** A guest pays for two people with one add-on; then both create their accounts. */
async function groupOrder(bumpDays: number | null, before?: (member: string, addonId: string) => Promise<void>, productDays: number | null = null) {
  visitor.ip = network();
  const course = await item({ checkout_profile: profileOf() }), addon = await bump(course.id, bumpDays, { auto_grant_duration_days: productDays }), email = mail('buyer');
  const opened = await openCheckout({ productId: course.id, email, quantity: 2, bumpProductIds: [addon.id] });
  const list = people(2) as Array<{ email: string }>;
  expect((await pay(opened, course.id, email, buyerValues(email, 2, list))).status).toBe(200);
  await before?.(list[1].email, addon.id);
  await settle(opened.body.checkoutSessionId, email);
  for (const address of [email, list[0].email]) await account(address);
  if (!before) await account(list[1].email);
  return { email, member: list[0].email, kept: list[1].email, addon };
}

describe('an add-on keeps the period it was sold for', () => {
  it('gives the buyer and every participant the period of the add-on', async () => {
    const o = await groupOrder(30);
    expect([days(o.email, o.addon.id), days(o.member, o.addon.id), days(o.kept, o.addon.id)]).toEqual([30, 30, 30]);
  });

  it.each([[53, 53], [0, null]])('puts the sold period of %s days above the product period for everyone in the group (#186)', async (sold, expected) => {
    const o = await groupOrder(sold, undefined, 30);
    expect([days(o.email, o.addon.id), days(o.member, o.addon.id), days(o.kept, o.addon.id)]).toEqual([expected, expected, expected]);
  });

  it('uses the product period for an add-on without its own', async () => {
    const o = await groupOrder(null);
    expect([days(o.email, o.addon.id), days(o.member, o.addon.id)]).toEqual([null, null]);
  });

  it('leaves a participant who had the add-on without an end as they were', async () => {
    const o = await groupOrder(30, async (member, addonId) => {
      const id = await account(member);
      const { error } = await db.from('user_product_access').insert({ user_id: id, product_id: addonId });
      if (error) throw error;
    });
    expect(days(o.kept, o.addon.id)).toBeNull();
  });

  it('gives the sold period when a coupon makes the whole cart free', async () => {
    visitor.ip = network();
    const course = await item(), addon = await bump(course.id, 30), email = mail('free');
    const code = await coupon(course.id, { discount_value: 100, allowed_product_ids: [] });
    const id = await account(email);
    const password = crypto.randomUUID();
    await db.auth.admin.updateUserById(id, { password });
    const { createClient } = await import('@supabase/supabase-js');
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    expect((await client.auth.signInWithPassword({ email, password })).error).toBeNull();
    expect((await client.auth.getUser()).data.user?.id).toBe(id);
    // Registered after the shared mocks, so the route sees this signed-in buyer.
    vi.resetModules();
    vi.doMock('@/lib/supabase/server', () => ({ createClient: async () => client, createPublicClient: () => client }));
    const free = await openCheckout({ productId: course.id, email, bumpProductIds: [addon.id], couponCode: code.code });
    vi.doUnmock('@/lib/supabase/server');
    expect(free.body).toEqual({ freeAccess: true });
    expect(days(email, addon.id)).toBe(30);
    sql(`DELETE FROM public.coupon_redemptions WHERE coupon_id='${code.id}'; DELETE FROM public.coupons WHERE id='${code.id}';`);
  });
});
