/**
 * API integration: POST /api/v1/users/:id/access for a bundle gives the buyer its components,
 * as a purchase does, so the buyer can open each component's content.
 * Run: bun run test:api (requires dev server + supabase running)
 * @see src/app/api/v1/users/[id]/access/route.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { post, supabase } from './setup';
import { deleteAuthUsers, deleteBundleItemsFor, deleteChecked } from '../helpers/db-cleanup';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const PASSWORD = 'TestPassword123!';

describe('POST /api/v1/users/:id/access for a bundle', () => {
  const key = randomUUID().slice(0, 8);
  const email = `w464-bundle-grant-${key}@example.com`;
  const slugs = { bundle: `w464-bundle-${key}`, timed: `w464-timed-${key}`, forever: `w464-forever-${key}` };
  const productIds: string[] = [];
  let userId = '';
  let ids: Record<keyof typeof slugs, string>;

  beforeAll(async () => {
    const created = await supabase.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (created.error) throw created.error;
    userId = created.data.user.id;
    const { data, error } = await supabase.from('products').insert([
      { name: 'W464 Bundle', slug: slugs.bundle, price: 40, currency: 'PLN', is_active: true, is_bundle: true, auto_grant_duration_days: null },
      { name: 'W464 Timed', slug: slugs.timed, price: 10, currency: 'PLN', is_active: true, is_bundle: false, auto_grant_duration_days: 30 },
      { name: 'W464 Forever', slug: slugs.forever, price: 10, currency: 'PLN', is_active: true, is_bundle: false, auto_grant_duration_days: null },
    ]).select('id, slug');
    if (error) throw error;
    const bySlug = new Map(data.map(row => [row.slug, row.id]));
    ids = { bundle: bySlug.get(slugs.bundle)!, timed: bySlug.get(slugs.timed)!, forever: bySlug.get(slugs.forever)! };
    productIds.push(...Object.values(ids));
    const items = await supabase.from('bundle_items').insert([
      { bundle_product_id: ids.bundle, component_product_id: ids.timed, display_order: 0 },
      { bundle_product_id: ids.bundle, component_product_id: ids.forever, display_order: 1 },
    ]);
    if (items.error) throw items.error;
  });

  afterAll(async () => {
    if (userId) await deleteAuthUsers(supabase, [userId]);
    await deleteBundleItemsFor(supabase, productIds);
    if (productIds.length) await deleteChecked('products', supabase.from('products').delete().in('id', productIds));
  });

  it('lets the buyer open every component of the granted bundle @W464', async () => {
    const { status } = await post(`/api/v1/users/${userId}/access`, { product_id: ids.bundle, access_duration_days: 7 });
    expect(status).toBe(201);

    const { data: rows, error } = await supabase.from('user_product_access')
      .select('product_id, access_expires_at, grant_source').eq('user_id', userId);
    expect(error).toBeNull();
    const byProduct = new Map((rows ?? []).map(row => [row.product_id, row]));
    expect([...byProduct.keys()].sort()).toEqual([ids.bundle, ids.timed, ids.forever].sort());
    expect(byProduct.get(ids.forever)!.access_expires_at).toBeNull();
    const timedDays = (Date.parse(byProduct.get(ids.timed)!.access_expires_at!) - Date.now()) / 86_400_000;
    expect(timedDays).toBeGreaterThan(29.9);
    expect(timedDays).toBeLessThan(30.1);
    expect(byProduct.get(ids.timed)!.grant_source).toBe('bundle');

    const buyer = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const login = await buyer.auth.signInWithPassword({ email, password: PASSWORD });
    expect(login.error).toBeNull();
    for (const slug of [slugs.timed, slugs.forever]) {
      const { data: hasAccess, error: accessError } = await buyer.rpc('check_user_product_access', { product_slug_param: slug });
      expect(accessError).toBeNull();
      expect(hasAccess, slug).toBe(true);
    }
  });
});
