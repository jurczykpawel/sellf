/**
 * Every paged API list serves its own next_cursor.
 * REQUIRES: Supabase running locally.
 */
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { createAdminClient } from '@/lib/supabase/admin';
import { GET as coupons } from '@/app/api/v1/coupons/route';
import { GET as imports } from '@/app/api/v1/imports/route';
import { GET as licenses } from '@/app/api/v1/licenses/route';
import { GET as orderBumps } from '@/app/api/v1/order-bumps/route';
import { GET as payments } from '@/app/api/v1/payments/route';
import { GET as products } from '@/app/api/v1/products/route';
import { GET as refundRequests } from '@/app/api/v1/refund-requests/route';
import { GET as tags } from '@/app/api/v1/tags/route';
import { GET as userAccess } from '@/app/api/v1/users/[id]/access/route';
import { GET as users } from '@/app/api/v1/users/route';
import { GET as variantGroups } from '@/app/api/v1/variant-groups/route';
import { GET as webhookLogs } from '@/app/api/v1/webhooks/logs/route';
import { GET as webhooks } from '@/app/api/v1/webhooks/route';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true, resolveCurrentTier: async () => 'business' }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({
  method: 'api_key', admin: { userId: buyer }, apiKey: { id: buyer }, scopes: Object.values((await import('@/lib/api')).API_SCOPES),
  supabase: (await import('@/lib/supabase/admin')).createAdminClient() }) }));

const sql = (statement: string) => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: statement, encoding: 'utf8' }).trim();
const key = randomUUID().slice(0, 8);
const ids = () => [randomUUID(), randomUUID(), randomUUID()];
const product = ids(), coupon = ids(), tag = ids(), group = ids(), bump = ids(), hook = ids(), log = ids(),
  batch = ids(), payment = ids(), refund = ids(), license = ids();
let buyer = '';
const rows = (list: string[], row: (id: string, n: number) => string) => list.map(row).join(',');
const quoted = (list: string[]) => list.map(id => `'${id}'`).join(',');

beforeAll(async () => {
  const created = await createAdminClient().auth.admin.createUser({ email: `p8a-page-${key}@example.com`, email_confirm: true });
  if (created.error) throw created.error;
  buyer = created.data.user.id;
  sql(`INSERT INTO public.products(id,name,slug,price,currency) VALUES ${rows(product, (id, n) => `('${id}','Paged ${key} ${n}','p8a-page-${key}-${n}',${n + 1},'PLN')`)};
    INSERT INTO public.user_product_access(user_id,product_id) VALUES ${rows(product, id => `('${buyer}','${id}')`)};
    INSERT INTO public.coupons(id,code,name,discount_type,discount_value) VALUES ${rows(coupon, (id, n) => `('${id}','P8A${key}${n}',${n ? 'NULL' : `'Paged ${n}'`},'percentage',10)`)};
    INSERT INTO public.tags(id,name,slug) VALUES ${rows(tag, (id, n) => `('${id}','p8a ${key} ${n}','p8a-${key}-${n}')`)};
    INSERT INTO public.variant_groups(id) VALUES ${rows(group, id => `('${id}')`)};
    INSERT INTO public.order_bumps(id,main_product_id,bump_product_id,bump_title) VALUES ${rows(bump, (id, n) => `('${id}','${product[0]}','${product[(n % 2) + 1]}','Bump ${n}')`).split('),(').slice(0, 2).join('),(')});
    INSERT INTO public.webhook_endpoints(id,url,secret) VALUES ${rows(hook, id => `('${id}','https://p8a.example.com/${id}','s')`)};
    INSERT INTO public.webhook_logs(id,event_type,status) VALUES ${rows(log, id => `('${id}','p8a.paged','success')`)};
    INSERT INTO public.import_batches(id,source_system,created_by) VALUES ${rows(batch, id => `('${id}','p8a','${buyer}')`)};
    INSERT INTO public.payment_transactions(id,session_id,product_id,customer_email,amount,currency) VALUES ${rows(payment, (id, n) => `('${id}','cs_p8a${key}${n}','${product[0]}','p8a-page-${key}-${n}@example.com',${n + 1},'PLN')`)};
    INSERT INTO public.refund_requests(id,transaction_id,customer_email,requested_amount,currency,product_id) VALUES ${rows(refund, (id, n) => `('${id}','${payment[n]}','p8a-page-${key}@example.com',1,'PLN','${product[0]}')`)};
    INSERT INTO public.issued_licenses(id,order_id,product_id,kid,license_key,original_seller_id) VALUES ${rows(license, (id, n) => `('${id}','pi_p8a${key}${n}','${product[0]}','kid','key-${n}','${buyer}')`)};`);
});
afterAll(async () => {
  sql(`DELETE FROM public.issued_licenses WHERE id IN (${quoted(license)});
    DELETE FROM public.refund_requests WHERE id IN (${quoted(refund)});
    DELETE FROM public.payment_transactions WHERE id IN (${quoted(payment)});
    DELETE FROM public.import_batches WHERE id IN (${quoted(batch)});
    DELETE FROM public.webhook_logs WHERE id IN (${quoted(log)});
    DELETE FROM public.webhook_endpoints WHERE id IN (${quoted(hook)});
    DELETE FROM public.order_bumps WHERE id IN (${quoted(bump)});
    DELETE FROM public.variant_groups WHERE id IN (${quoted(group)});
    DELETE FROM public.tags WHERE id IN (${quoted(tag)});
    DELETE FROM public.coupons WHERE id IN (${quoted(coupon)});
    DELETE FROM public.user_product_access WHERE user_id='${buyer}';
    DELETE FROM public.products WHERE id IN (${quoted(product)});`);
  await createAdminClient().auth.admin.deleteUser(buyer);
});

type Handler = (request: NextRequest, context: never) => Promise<Response>;
type Page = { data: { id: string }[]; pagination: { next_cursor: string | null } };
/** Follows next_cursor for up to `pages` pages and returns the ids in the order served. */
async function walk(handler: Handler, query: string, limit = 1, pages = 3) {
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < pages; page++) {
    const url = `http://localhost/api/v1/list?limit=${limit}&${query}${cursor ? `&cursor=${cursor}` : ''}`;
    const response: Response = await handler(new NextRequest(url), { params: Promise.resolve({ id: buyer }) } as never);
    const body = await response.json() as Page;
    expect([page, response.status, body]).toEqual([page, 200, expect.objectContaining({ data: expect.any(Array) })]);
    seen.push(...body.data.map(row => row.id));
    cursor = body.pagination.next_cursor;
    if (!cursor) break;
  }
  return seen;
}

describe('paged API lists', () => {
  it('serves the third of three licenses on the second page', async () => {
    const seen = await walk(licenses, `product_id=${product[0]}`, 2);
    expect(seen.sort()).toEqual([...license].sort());
  });

  it.each(['name', '-name'])('serves every row once when some have no value: sort=%s', async sort => {
    const seen = await walk(coupons, `search=P8A${key}&sort=${sort}`, 1, 5);
    expect(seen.sort()).toEqual([...coupon].sort());
  });

  it.each<[string, Handler, string]>([
    ['coupons', coupons, ''], ['coupons by code', coupons, 'sort=code'], ['coupons by name', coupons, 'sort=name'],
    ['coupons by last update', coupons, 'sort=-updated_at'], ['coupons by usage', coupons, 'sort=-current_usage_count'],
    ['imports', imports, ''], ['order bumps', orderBumps, ''],
    ['payments', payments, ''], ['payments by amount', payments, 'sort=amount'], ['payments by email', payments, 'sort=customer_email'],
    ['products', products, ''], ['products by name', products, 'sort_by=name'], ['products by price', products, 'sort_by=price'],
    ['products by last update', products, 'sort_by=updated_at'], ['products by active', products, 'sort_by=is_active'],
    ['products by featured', products, 'sort_by=is_featured'], ['products by slug', products, 'sort_by=slug'],
    ['refund requests', refundRequests, ''], ['tags', tags, ''], ['tags by name', tags, 'sort_by=name'], ['tags by slug', tags, 'sort_by=slug'],
    ['user access', userAccess, ''], ['users', users, ''], ['users by email', users, 'sort_by=email'],
    ['users by products', users, 'sort_by=total_products'], ['users by value', users, 'sort_by=total_value'],
    ['users by sign-in', users, 'sort_by=last_sign_in_at'], ['users by grant', users, 'sort_by=last_access_granted_at&sort_order=asc'],
    ['variant groups', variantGroups, ''], ['webhook logs', webhookLogs, ''], ['webhooks', webhooks, ''],
  ])('follows next_cursor: %s', async (_, handler, query) => {
    const seen = await walk(handler, query);
    expect([seen.length, new Set(seen).size]).toEqual([3, 3]);
  });
});
