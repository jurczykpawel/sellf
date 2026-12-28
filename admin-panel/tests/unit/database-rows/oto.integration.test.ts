/** An offer after purchase that expired stays expired after the hourly cleanup (F-87bfd08fd4). */
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { account, db, order, product, sql } from './db';

const admin = vi.hoisted(() => ({ id: '' }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({
  method: 'api_key', admin: { userId: admin.id }, apiKey: { id: admin.id }, scopes: ['*'],
  supabase: (await import('@/lib/supabase/admin')).createAdminClient() }) }));

async function offer() {
  const source = await product({ price: 0 }), upsell = await product(), downsell = await product();
  sql(`INSERT INTO public.oto_offers(source_product_id,oto_product_id,discount_type,discount_value,duration_minutes,downsell_product_id,downsell_discount_type,downsell_discount_value,downsell_duration_minutes)
    VALUES('${source.id}','${upsell.id}','percentage',50,15,'${downsell.id}','percentage',30,15);`);
  return source.id;
}
const generate = async (source: string, email: string, transaction?: string) => {
  const { data, error } = await db.rpc('generate_oto_coupon', { source_product_id_param: source, customer_email_param: email, transaction_id_param: transaction });
  expect(error).toBeNull();
  return data as { has_oto: boolean; coupon_code: string; reason?: string };
};
const rows = (email: string) => sql(`SELECT coupon_role || ':' || is_active FROM public.coupons WHERE allowed_emails = jsonb_build_array('${email}') ORDER BY coupon_role;`);
async function expireAndClean(email: string) {
  sql(`UPDATE public.coupons SET expires_at=now()-interval '2 hours' WHERE allowed_emails = jsonb_build_array('${email}');`);
  expect((await db.rpc('cleanup_expired_oto_coupons')).error).toBeNull();
}

describe('offer after purchase', () => {
  it('shows the same coupon again while it is valid', async () => {
    const source = await offer(), email = `oto-${randomUUID()}@example.com`;
    const first = await generate(source, email);
    await db.rpc('cleanup_expired_oto_coupons');
    expect((await generate(source, email)).coupon_code).toBe(first.coupon_code);
  });

  it.each([['a free claim', false], ['a paid order', true]])('stays expired after the cleanup for %s', async (_name, paid) => {
    const source = await offer(), buyer = await account();
    const transaction = paid ? order(source, buyer).id : undefined;
    expect((await generate(source, buyer.email, transaction)).has_oto).toBe(true);
    await expireAndClean(buyer.email);
    expect(await generate(source, buyer.email, transaction)).toMatchObject({ has_oto: false, reason: 'existing_oto_coupon_unavailable' });
    expect(rows(buyer.email)).toBe('downsell:false\nupsell:false');
    // A later claim of the same product finds the offer of the purchase too.
    expect((await generate(source, buyer.email)).has_oto).toBe(false);
  });

  // The return page passes the address as Stripe has it; the offer page looks it up in lower case (#176).
  it.each([['a paid order', true], ['a claim without an order', false]])('opens for an address typed with capital letters after %s', async (_name, paid) => {
    const source = await offer(), id = randomUUID(), typed = `Jan.Kowalski-${id}@Example.com`;
    const transaction = paid ? order(source, await account()).id : undefined;
    const { coupon_code } = await generate(source, typed, transaction);
    const { GET } = await import('@/app/api/oto/info/route');
    const query = new URLSearchParams({ code: coupon_code, email: typed });
    expect(await (await GET(new NextRequest(`http://localhost/api/oto/info?${query}`))).json()).toMatchObject({ valid: true });
    expect((await generate(source, typed.toLowerCase(), transaction)).coupon_code).toBe(coupon_code);
  });

  it('keeps one row per transaction and per offer and address, and lists none of them', async () => {
    const source = await offer(), buyer = await account(), transaction = order(source, buyer).id;
    admin.id = buyer.id;
    await generate(source, buyer.email, transaction);
    await expireAndClean(buyer.email);
    await generate(source, buyer.email, order(source, buyer).id);
    await expireAndClean(buyer.email);
    expect(rows(buyer.email).split('\n')).toHaveLength(4);
    const { GET } = await import('@/app/api/v1/coupons/route');
    const listed = await (await GET(new NextRequest('http://localhost/api/v1/coupons?limit=100&sort=-created_at'))).json();
    expect(listed.data.filter((c: { allowed_emails: string[] }) => c.allowed_emails?.includes(buyer.email))).toEqual([]);
    expect(listed.data).toBeInstanceOf(Array);
  });
});
