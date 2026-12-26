/** Variants, price history, partner rules and offers follow the products visibility rule. */
import { db, sql, tag, cleanup, makeAdmin } from '../api-key-scopes/shop';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';

const url = process.env.SUPABASE_URL!, anonKey = process.env.SUPABASE_ANON_KEY!;
const DAY = 86_400_000, at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const ids: Record<string, string> = {};
let groupId = '', groupSlug = '', offGroupId = '', member = '';
let guest: SupabaseClient, admin: SupabaseClient;

beforeAll(async () => {
  const service = await db();
  guest = createClient(url, anonKey, { auth: { persistSession: false } });
  const owner = await makeAdmin(), password = `Pw-${tag()}-9x!`;
  await service.auth.admin.updateUserById(owner.userId, { password });
  admin = createClient(url, anonKey, { auth: { persistSession: false } });
  await admin.auth.signInWithPassword({ email: owner.email, password });
  for (const [name, fields] of Object.entries({
    onSale: {}, scheduled: { available_from: at(7) }, ended: { available_until: at(-1) }, off: { is_active: false },
    source: {},
  })) {
    const slug = `public-data-${name.toLowerCase()}-${tag()}`;
    const { data, error } = await service.from('products').insert({ name: slug, slug, price: 30, currency: 'USD', is_active: true, is_listed: true, ...fields }).select('id').single();
    if (error) throw error;
    ids[name] = data.id;
    await service.from('product_price_history').insert({ product_id: data.id, price: 30, currency: 'USD' });
  }
  cleanup(async () => { await service.from('products').delete().in('id', Object.values(ids)); });
  groupSlug = `public-data-${tag()}`;
  const group = await service.from('variant_groups').insert({ name: groupSlug, slug: groupSlug }).select('id').single();
  const off = await service.from('variant_groups').insert({ name: `${groupSlug}-off`, slug: `${groupSlug}-off`, is_active: false }).select('id').single();
  groupId = group.data!.id; offGroupId = off.data!.id;
  cleanup(async () => { await service.from('variant_groups').delete().in('id', [groupId, offGroupId]); });
  const linked = await service.from('product_variant_groups').insert(['onSale', 'scheduled', 'ended', 'off'].map((name, i) => ({ group_id: groupId, product_id: ids[name], display_order: i })));
  if (linked.error) throw linked.error;
  const offer = await service.from('oto_offers').insert({ source_product_id: ids.source, oto_product_id: ids.onSale, discount_type: 'percentage', discount_value: 30 });
  if (offer.error) throw offer.error;
});

const all = () => [ids.onSale, ids.scheduled, ids.ended, ids.off];

describe('products outside their sale window', () => {
  it('are left out of the variant choice, by id and by slug', async () => {
    for (const call of [guest.rpc('get_variant_group', { p_group_id: groupId }), guest.rpc('get_variant_group_by_slug', { p_slug: groupSlug })]) {
      expect(((await call).data as Array<{ id: string }>).map(row => row.id)).toEqual([ids.onSale]);
    }
  });
  it('are left out of the public variant entries', async () => {
    const { data } = await guest.from('product_variant_groups').select('product_id').eq('group_id', groupId);
    expect(data!.map(row => row.product_id)).toEqual([ids.onSale]);
  });
  it('have no public price history', async () => {
    const { data, error } = await guest.from('omnibus_price_history').select('product_id').in('product_id', all());
    expect(error).toBeNull();
    expect([...new Set(data!.map(row => row.product_id))]).toEqual([ids.onSale]);
  });
  it('are all visible to the administrator', async () => {
    const entries = await admin.from('product_variant_groups').select('product_id').eq('group_id', groupId);
    expect(entries.data).toHaveLength(4);
    const groups = await admin.from('variant_groups').select('id').in('id', [groupId, offGroupId]);
    expect(groups.data).toHaveLength(2);
    expect((await guest.from('variant_groups').select('id').in('id', [groupId, offGroupId])).data).toEqual([{ id: groupId }]);
  });
  it('have no rule in the partner portal summary', async () => {
    const service = await db(), code = `pd-${tag()}`;
    member = sql(`INSERT INTO public.affiliate_memberships (code, display_name, status, accepted_terms_version, accepted_at) VALUES ('${code}','Partner','approved','v1',now()) RETURNING id;`);
    const coupon = sql(`INSERT INTO public.coupons (code, discount_type, discount_value) VALUES ('${code.toUpperCase()}','percentage',10) RETURNING id;`);
    cleanup(() => sql(`SET session_replication_role = replica; DELETE FROM public.affiliate_rules WHERE product_id IN (${all().map(id => `'${id}'`)}); DELETE FROM public.affiliate_coupon_bindings WHERE member_id='${member}'; DELETE FROM public.affiliate_memberships WHERE id='${member}'; DELETE FROM public.coupons WHERE id='${coupon}';`));
    sql(`SET session_replication_role = replica; INSERT INTO public.affiliate_coupon_bindings (coupon_id, member_id, version) VALUES ('${coupon}','${member}',1);
      INSERT INTO public.affiliate_rules (product_id, revision, enabled, percentage_bps) VALUES ${all().map(id => `('${id}',1,true,1000)`)};`);
    const { data, error } = await service.rpc('affiliate_portal_summary', { p_member: member, p_as_of: new Date().toISOString() });
    expect(error).toBeNull();
    const mine = (data as { rules: Array<{ product: string }> }).rules.filter(rule => rule.product.startsWith('public-data-'));
    expect(mine.map(rule => rule.product.split('-')[2])).toEqual(['onsale']);
  });
});

describe('offer terms', () => {
  it('anyone reads which product follows which', async () => {
    const { data, error } = await guest.from('oto_offers').select('id, source_product_id, oto_product_id, is_active').eq('source_product_id', ids.source).single();
    expect(error).toBeNull();
    expect(data!.oto_product_id).toBe(ids.onSale);
  });
  it.each(['*', 'discount_value', 'discount_type', 'duration_minutes', 'downsell_product_id', 'downsell_discount_value'])('keeps %s on the server', async column => {
    for (const client of [guest, admin]) expect((await client.from('oto_offers').select(column).eq('source_product_id', ids.source)).error?.code).toBe('42501');
  });
});
