/** Pending free-product requests of one address: the newest twenty stay. @see prepare_free_grant */
import { db, network, address, product, remember, signedIn, SITE } from './helpers';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const client = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => client.current }));
import { GET } from '@/app/[locale]/auth/product-access/route';
import { POST as grantAccess } from '@/app/api/public/products/[slug]/grant-access/route';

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

  const access = async (userId: string, productId: string) =>
    (await db.from('user_product_access').select('product_id').eq('user_id', userId).eq('product_id', productId)).data!;
  /** Where the sign-in link's route sends the signed-in buyer. */
  const follow = async (slug: string, requestId: string) => {
    const thrown = await GET(new Request(`${SITE}/auth/product-access?product=${slug}&free_grant=${requestId}`)).catch((e: unknown) => e);
    return String((thrown as { digest?: string }).digest).split(';')[2];
  };
  const claim = (slug: string) => grantAccess(new NextRequest(`${SITE}/api/public/products/${slug}/grant-access`, { method: 'POST', headers: { 'content-length': '0' } }), { params: Promise.resolve({ slug }) });

  it('sends the link of a dropped request to the product page, where one claim grants it', async () => {
    network();
    const email = remember(address('free-link'));
    const user = await signedIn(email);
    client.current = user.client;
    const dropped = (await prepare(email, items[0].id)).data as string;
    for (const item of items.slice(1, 21)) await prepare(email, item.id);
    expect((await db.from('free_grant_contexts').select('id').eq('id', dropped)).data).toEqual([]);
    expect(await follow(items[0].slug, dropped)).toBe(`/p/${items[0].slug}`);
    expect(await access(user.id, items[0].id)).toEqual([]);
    expect((await claim(items[0].slug)).status).toBe(200);
    expect(await access(user.id, items[0].id)).toHaveLength(1);
  });

  it('grants nothing for a made-up request', async () => {
    network();
    const user = await signedIn(remember(address('free-made-up')));
    client.current = user.client;
    expect(await follow(items[0].slug, randomUUID())).toBe(`/p/${items[0].slug}`);
    expect(await access(user.id, items[0].id)).toEqual([]);
  });
});
