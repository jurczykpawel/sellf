/**
 * A free claim gives the time the seller set (F-d9a09eb118) and goes through the server only, which also
 * stops it during server maintenance (X-43167c5da9).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { grantFreeProductAccess } from '@/lib/services/free-product-access';
import { account, days, db, product, sql, type Account } from './db';

async function freeBundle(componentDays = 30) {
  const bundle = await product({ price: 0, is_bundle: true }), component = await product({ auto_grant_duration_days: componentDays });
  sql(`INSERT INTO public.bundle_items(bundle_product_id,component_product_id) VALUES('${bundle.id}','${component.id}');`);
  return { bundle, component };
}
const claim = (who: Account, item: { id: string; slug: string }) =>
  grantFreeProductAccess(who.client, db, { product: item, user: who, deferLeadEvent: true });
/** The claim as the server's own function sees a signed-in account, with a duration a caller chose. */
const claimFor = (who: Account, slug: string, duration: string) => sql(`BEGIN;
  SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"${who.id}"}',true);
  SELECT public.grant_free_product_access('${slug}',${duration}); COMMIT;`);
const expire = (who: Account, productId: string) =>
  sql(`SET sellf.access_recompute='on'; UPDATE public.user_product_access SET access_granted_at=now()-interval '2 days', access_expires_at=now()-interval '1 day' WHERE user_id='${who.id}' AND product_id='${productId}';`);

afterEach(() => { delete process.env.SELLF_MAINTENANCE; });

describe('a free bundle with a 30-day course', () => {
  it('gives 30 days', async () => {
    const who = await account(), { bundle, component } = await freeBundle();
    expect((await claim(who, bundle)).accessGranted).toBe(true);
    expect(days(who.id, component.id)).toBe(30);
  });

  it('gives 30 days to ten claims at once', async () => {
    const who = await account(), { bundle, component } = await freeBundle();
    const results = await Promise.all(Array.from({ length: 10 }, () => claim(who, bundle)));
    expect(results.filter(r => r.accessGranted)).toHaveLength(10);
    expect(days(who.id, component.id)).toBe(30);
  });

  it('claimed again after the bundle ended, ends the course at the later of the two dates', async () => {
    const who = await account(), { bundle, component } = await freeBundle();
    await claim(who, bundle);
    expire(who, bundle.id);
    await claim(who, bundle);
    expect(days(who.id, component.id)).toBe(30);
  });

  it('keeps the seller’s term whatever duration the caller sends', async () => {
    const who = await account(), { bundle } = await freeBundle();
    claimFor(who, bundle.slug, '1');
    expect(days(who.id, bundle.id)).toBeNull();
  });

  it('a purchase and its renewal still add their periods', async () => {
    const who = await account(), { bundle, component } = await freeBundle();
    for (let n = 0; n < 2; n++) expect((await db.rpc('grant_product_and_bundle_components', { user_id_param: who.id, product_id_param: bundle.id })).error).toBeNull();
    expect(days(who.id, component.id)).toBe(60);
  });
});

describe('free claims go through the server', () => {
  it('a signed-in account cannot call the claim functions itself', async () => {
    const who = await account(), item = await product({ price: 0 });
    expect((await who.client.rpc('grant_free_product_access', { product_slug_param: item.slug })).error?.code).toBe('42501');
    expect((await who.client.rpc('grant_free_with_context', { product_slug_param: item.slug })).error?.code).toBe('42501');
    expect((await who.client.rpc('grant_free_for_user' as never, { p_user_id: who.id, product_slug_param: item.slug } as never)).error?.code).toBe('42501');
    expect(days(who.id, item.id)).toBeUndefined();
  });

  it('server maintenance refuses a new claim', async () => {
    const who = await account(), item = await product({ price: 0 });
    process.env.SELLF_MAINTENANCE = 'true';
    expect(await claim(who, item)).toMatchObject({ accessGranted: false, maintenance: true });
    expect(days(who.id, item.id)).toBeUndefined();
  });
});
