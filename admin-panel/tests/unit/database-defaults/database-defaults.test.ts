/**
 * Database defaults: a new function or sequence is closed until it is granted, a switched-off variant group
 * is for administrators only, and a product is owned by an administrator.
 * Runs as the real API roles through PostgREST. REQUIRES: `npx supabase start` + `npx supabase db reset`.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const URL = process.env.SUPABASE_URL!;
const ANON = process.env.SUPABASE_ANON_KEY!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const anon = createClient(URL, ANON, options);

function sql(statement: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
    { input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

const tag = randomUUID().slice(0, 8);
const userIds: string[] = [];
const productIds: string[] = [];
const groupIds: string[] = [];

async function account(name: string): Promise<{ id: string; client: SupabaseClient }> {
  const email = `dd-${name}-${tag}@example.com`, password = `Pw-${randomUUID()}`;
  const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  userIds.push(created.data.user.id);
  const client = createClient(URL, ANON, options);
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return { id: created.data.user.id, client };
}

function product(extra = ''): string {
  const id = randomUUID();
  productIds.push(id);
  sql(`INSERT INTO public.products(id,name,slug,price,currency) VALUES('${id}','dd ${tag}','dd-${id}',100,'PLN'); ${extra}`);
  return id;
}

/** Calls a function as soon as PostgREST knows it (a missing function answers PGRST202). */
async function rpc(client: SupabaseClient, name: string) {
  for (let attempt = 0; ; attempt++) {
    const result = await client.rpc(name);
    if (result.error?.code !== 'PGRST202' || attempt > 50) return result;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}

let admin: Awaited<ReturnType<typeof account>>;
let buyer: Awaited<ReturnType<typeof account>>;

beforeAll(async () => {
  admin = await account('admin');
  buyer = await account('buyer');
  sql(`INSERT INTO public.admin_users(user_id) VALUES('${admin.id}') ON CONFLICT DO NOTHING;`);
});

afterAll(async () => {
  sql(`DROP FUNCTION IF EXISTS public.dd_probe_${tag}(); DROP SEQUENCE IF EXISTS public.dd_seq_${tag};`);
  for (const id of groupIds) sql(`DELETE FROM public.variant_groups WHERE id='${id}';`);
  for (const id of productIds) sql(`DELETE FROM public.coupons WHERE allowed_product_ids ? '${id}'; DELETE FROM public.products WHERE id='${id}';`);
  for (const id of userIds) await service.auth.admin.deleteUser(id);
});

describe('honest paths', () => {
  it('a guest browses products, a buyer reads their own profile, an administrator saves a priced coupon', async () => {
    const id = product();
    expect((await anon.from('products').select('id').eq('id', id)).data).toEqual([{ id }]);
    expect((await buyer.client.from('profiles').select('id').eq('id', buyer.id)).data).toEqual([{ id: buyer.id }]);
    // coupons_set_price_whole and the product trigger call currency_minor_factor as the writing role.
    const coupon = await admin.client.from('coupons').insert({
      code: `DD${tag}`, discount_type: 'set_price', discount_value: 50, currency: 'PLN', allowed_product_ids: [id],
    }).select('code');
    expect(coupon.error).toBeNull();
    const saved = await admin.client.from('products').update({ price: 120 }).eq('id', id).select('price');
    expect(saved.error).toBeNull();
    expect(saved.data).toHaveLength(1);
  });

  it('a guest cannot write the tables whose checks call a function', async () => {
    const coupon = await anon.from('coupons').insert({ code: `DDA${tag}`, discount_type: 'percentage', discount_value: 5 });
    expect(coupon.error?.code).toBe('42501');
    const order = await buyer.client.from('payment_transactions').insert({ customer_email: 'x@example.com' });
    expect(order.error?.code).toBe('42501');
  });
});

describe('a new function is closed until it is granted', () => {
  beforeAll(() => {
    sql(`CREATE FUNCTION public.dd_probe_${tag}() RETURNS integer LANGUAGE sql AS 'SELECT 1'; NOTIFY pgrst, 'reload schema';`);
  });

  it('a guest and a signed-in buyer cannot call a function created without a grant', async () => {
    expect((await rpc(service, `dd_probe_${tag}`)).data).toBe(1);
    expect((await rpc(anon, `dd_probe_${tag}`)).error?.code).toBe('42501');
    expect((await rpc(buyer.client, `dd_probe_${tag}`)).error?.code).toBe('42501');
  });

  it('no function of the public schema is left open to PUBLIC', () => {
    expect(sql(`SELECT coalesce(string_agg(p.oid::regprocedure::text, ',' ORDER BY 1), '') FROM pg_proc p
      WHERE p.pronamespace='public'::regnamespace
        AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee=0)
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e');`)).toBe('');
  });

  it('an extension the database owner installs later stays usable by the API roles', () => {
    expect(sql(`BEGIN; CREATE EXTENSION citext WITH SCHEMA extensions; SET LOCAL ROLE anon;
      SELECT 'A'::extensions.citext OPERATOR(extensions.=) 'a'::extensions.citext; ROLLBACK;`)).toBe('t');
  });
});

describe('unused privileges are gone', () => {
  it('there is no cached administrator check', async () => {
    expect((await anon.rpc('is_admin_cached')).error?.code).toBe('PGRST202');
  });

  it('a guest cannot move a sequence, existing or new', () => {
    sql(`CREATE SEQUENCE public.dd_seq_${tag};`);
    expect(sql(`SELECT coalesce(string_agg(relname, ','), '') FROM pg_class WHERE relnamespace='public'::regnamespace
      AND relkind='S' AND CASE WHEN relkind='S' THEN has_sequence_privilege('anon', oid, 'UPDATE') END;`)).toBe('');
  });

  it('a switched-off variant group is readable by administrators only', async () => {
    const productId = product();
    const [on, off] = [randomUUID(), randomUUID()];
    groupIds.push(on, off);
    sql(`INSERT INTO public.variant_groups(id,name,slug,is_active) VALUES('${on}','on','dd-on-${tag}',true),('${off}','off','dd-off-${tag}',false);
      INSERT INTO public.product_variant_groups(group_id,product_id,variant_name) VALUES('${on}','${productId}','a'),('${off}','${productId}','b');`);
    const seen = async (client: SupabaseClient) => ({
      groups: (await client.from('variant_groups').select('id').in('id', [on, off])).data?.map(r => r.id).sort(),
      links: (await client.from('product_variant_groups').select('group_id').in('group_id', [on, off])).data?.map(r => r.group_id).sort(),
    });
    expect(await seen(anon)).toEqual({ groups: [on], links: [on] });
    expect(await seen(buyer.client)).toEqual({ groups: [on], links: [on] });
    expect(await seen(admin.client)).toEqual({ groups: [on, off].sort(), links: [on, off].sort() });
  });
});

describe('a product is owned by an administrator', () => {
  const release = readFileSync(path.resolve(__dirname, '../../../../supabase/migrations/20261222120000_release_2026_12_6.sql'), 'utf8');
  const repair = release.match(/^-- Product owners\.$[\s\S]*?^-- End of product owners\.$/m)?.[0] ?? '';

  it('returns a product of a self-declared account to the first administrator and keeps a former administrator', () => {
    const [first, later, planted, former, former2] = Array.from({ length: 5 }, () => randomUUID());
    const [a, b, c] = Array.from({ length: 3 }, () => randomUUID());
    const user = (id: string, meta: string) => `('00000000-0000-0000-0000-000000000000','${id}','authenticated','authenticated','dd-${id}@example.com','${meta}')`;
    const result = JSON.parse(sql(`BEGIN;
      DELETE FROM public.admin_users;
      INSERT INTO auth.users(instance_id,id,aud,role,email,raw_user_meta_data) VALUES ${[user(first, '{}'), user(later, '{}'),
        user(planted, '{"is_admin":"true"}'), user(former, '{"is_admin":true}'), user(former2, '{"is_admin":"maybe"}')].join(',')};
      INSERT INTO public.admin_users(user_id,created_at) VALUES('${first}', now() - interval '2 days'),('${later}', now() - interval '1 day');
      INSERT INTO public.products(id,name,slug,price,currency,seller_id) VALUES
        ('${a}','a','dd-${a}',10,'PLN','${planted}'),('${b}','b','dd-${b}',10,'PLN','${former}'),('${c}','c','dd-${c}',10,'PLN','${former2}');
      INSERT INTO public.seller_license_keys(seller_id,original_seller_id,kid,public_key,encrypted_key,encryption_iv,encryption_tag,custody)
        VALUES('${former}','${former}','dd-${tag}','p','e','i','t','managed');
      INSERT INTO public.seller_embed_settings(seller_id,allowed_embed_origins) VALUES('${planted}','{https://planted.example}'),('${former}','{https://former.example}');
      ${repair}
      ${repair}
      SELECT json_build_object(
        'owners', (SELECT json_object_agg(name, seller_id) FROM public.products WHERE id IN ('${a}','${b}','${c}')),
        'embed', (SELECT json_agg(seller_id) FROM public.seller_embed_settings WHERE seller_id IN ('${planted}','${former}')));
      ROLLBACK;`).split('\n').at(-1)!);
    expect(result).toEqual({ owners: { a: first, b: former, c: former2 }, embed: [former] });
  });
});
