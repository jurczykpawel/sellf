/** Pending free-product requests of one address: the newest twenty stay. @see prepare_free_grant */
import { db, network, address, product, remember, signedIn, SITE } from './helpers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
const client = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => client.current }));
import { GET } from '@/app/[locale]/auth/product-access/route';

const items: Array<{ id: string; slug: string }> = [];
beforeAll(async () => { for (let i = 0; i < 22; i++) items.push(await product()); });

const prepare = (email: string, productId: string) => db.rpc('prepare_free_grant', { p_email: email, p_product_id: productId, p_values: {} });
const pending = async (email: string) => {
  const { data } = await db.from('free_grant_contexts').select('product_id').eq('email', email).is('claimed_at', null);
  return new Set(data!.map(r => r.product_id));
};

describe('pending free products', () => {
  it('takes the 21st product and drops the request asked for longest ago', async () => {
    const email = address('free-21');
    for (const item of items.slice(0, 20)) expect((await prepare(email, item.id)).error).toBeNull();
    expect((await prepare(email, items[0].id)).error).toBeNull();
    expect((await prepare(email, items[20].id)).error).toBeNull();
    const left = await pending(email);
    expect(left.size).toBe(20);
    expect(left.has(items[1].id)).toBe(false);
    expect(left.has(items[0].id)).toBe(true);
    expect(left.has(items[20].id)).toBe(true);
  });

  it('keeps twenty products under two requests at once', async () => {
    const email = address('free-race');
    for (const item of items.slice(0, 19)) await prepare(email, item.id);
    const results = await Promise.all(items.slice(19, 22).map(item => prepare(email, item.id)));
    expect(results.map(r => r.error)).toEqual([null, null, null]);
    expect((await pending(email)).size).toBe(20);
  });

  it('grants the free product from a link whose request was dropped', async () => {
    network();
    const email = remember(address('free-link'));
    const user = await signedIn(email);
    client.current = user.client;
    const dropped = (await prepare(email, items[0].id)).data as string;
    for (const item of items.slice(1, 21)) await prepare(email, item.id);
    expect((await db.from('free_grant_contexts').select('id').eq('id', dropped)).data).toEqual([]);
    await GET(new Request(`${SITE}/auth/product-access?product=${items[0].slug}&free_grant=${dropped}`)).catch(() => undefined);
    const access = await db.from('user_product_access').select('product_id').eq('user_id', user.id).eq('product_id', items[0].id);
    expect(access.data).toHaveLength(1);
  });
});
