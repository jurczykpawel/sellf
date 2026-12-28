import { randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { buildOpenApiSpec } from '@/lib/api/openapi/spec';
import * as tags from '@/app/api/v1/tags/route';
import * as tagsDetail from '@/app/api/v1/tags/[id]/route';
import * as variantGroups from '@/app/api/v1/variant-groups/route';
import * as variantGroupsDetail from '@/app/api/v1/variant-groups/[id]/route';
import * as orderBumps from '@/app/api/v1/order-bumps/route';
import * as orderBumpsDetail from '@/app/api/v1/order-bumps/[id]/route';
import * as coupons from '@/app/api/v1/coupons/route';
import * as couponsDetail from '@/app/api/v1/coupons/[id]/route';
import * as oto from '@/app/api/v1/products/[id]/oto/route';
import { GET as stats } from '@/app/api/v1/coupons/[id]/stats/route';

const authenticate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate }));

const spec = buildOpenApiSpec();
const ajv = new Ajv2020({ strict: false });
const id = randomUUID();
const other = randomUUID();
const now = new Date().toISOString();
const tag = { name: 'Course', slug: id };
const base = { id, ...tag, created_at: now };
const active = { is_active: true, updated_at: now };
const product = { id, ...tag, price: 12.5, currency: 'PLN', icon: null, is_active: true };
const bump = { main_product_id: id, bump_product_id: other, bump_title: 'Extra' };
const discount = { discount_type: 'percentage', discount_value: 20 };
const coupon = { code: 'ABC123', ...discount };
const rows: Record<string, object> = {
  tags: base, products: product, variant_groups: { ...base, ...active },
  product_variant_groups: { id: other, product_id: id, group_id: id, created_at: now, variant_name: null,
    is_featured: false, display_order: 0, products: product },
  order_bumps: { id, ...active, ...bump, created_at: now, bump_price: null, bump_description: null,
    display_order: 0, access_duration_days: null, urgency_duration_minutes: null,
    main_product: product, bump_product: { ...product, id: other } },
  oto_offers: { ...discount, oto_product_id: other, duration_minutes: 15, oto_product: { ...product, id: other },
    downsell_product_id: null, downsell_product: null, downsell_discount_value: null,
    downsell_discount_type: null, downsell_duration_minutes: null },
  coupons: { id, ...active, ...coupon, created_at: now, name: null, currency: null, starts_at: now,
    expires_at: null, is_public: false, usage_limit_global: null, usage_limit_per_user: 1, current_usage_count: 1,
    allowed_emails: null, allowed_product_ids: [], exclude_order_bumps: false, is_oto_coupon: false,
    oto_offer_id: null, source_transaction_id: null },
  coupon_redemptions: { id, customer_email: id + '@example.test', discount_amount: 2.5, redeemed_at: now, transaction_id: other },
  payment_transactions: { id: other, currency: 'PLN', product_id: id, products: product },
};

beforeEach(() => {
  const from = (table: string) => {
    const row = rows[table];
    return {
      data: [row], count: 1,
      upsert: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(), delete: vi.fn().mockReturnThis(),
      single: async () => ({ data: row }), maybeSingle: async () => ({ data: row }),
    };
  };
  authenticate.mockResolvedValue({ supabase: { from }, scopes: ['coupons:read'] });
});

type Operation = { operationId: string; responses: Record<number, { content: { 'application/json': {
  schema: { properties: { data: { $ref?: string; items?: { $ref: string } } } }
} } }> };
const cases = [
  ['list_tags', tags.GET, 'slug'],
  ['create_tag', tags.POST, 'slug', tag],
  ['get_tag', tagsDetail.GET, 'slug'],
  ['update_tag', tagsDetail.PATCH, 'slug', tag],
  ['list_variant_groups', variantGroups.GET, 'products'],
  ['create_variant_group', variantGroups.POST, 'products_count', { products: [{ product_id: id }, { product_id: other }] }],
  ['get_variant_group', variantGroupsDetail.GET, 'products'],
  ['update_variant_group', variantGroupsDetail.PATCH, 'products', { name: 'New' }],
  ['list_order_bumps', orderBumps.GET, 'bump_price'],
  ['create_order_bump', orderBumps.POST, 'bump_price', bump],
  ['get_order_bump', orderBumpsDetail.GET, 'bump_price'],
  ['update_order_bump', orderBumpsDetail.PATCH, 'bump_price', { bump_title: 'New' }],
  ['get_product_oto', oto.GET, 'has_oto'],
  ['set_product_oto', oto.PUT, 'duration_minutes', { oto_product_id: other }],
  ['list_coupons', coupons.GET, 'discount_type'],
  ['create_coupon', coupons.POST, 'discount_type', coupon],
  ['get_coupon', couponsDetail.GET, 'discount_type'],
  ['update_coupon', couponsDetail.PATCH, 'discount_type', { name: 'New' }],
  ['get_coupon_stats', stats, 'summary'],
] as const;

it.each(cases)('%s describes the actual response', async (name, handler, field, input) => {
  const [path, method, op] = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods as Record<string, Operation>).map(([method, op]) => [path, method, op] as const))
    .find(([, , op]) => op.operationId === name)!;
  const status = method === 'post' ? 201 : 200;
  const schema = op.responses[status].content['application/json'].schema;
  const data = schema.properties.data;
  const ref = (data.items ?? data).$ref;
  expect(ref).toBeDefined();
  expect(spec.components.schemas[ref!.split('/').pop()!].properties).toHaveProperty(field);
  const validate = ajv.compile({ ...schema, components: spec.components });
  const request = new NextRequest('http://localhost/api/v1' + path.replace('{id}', id), {
    method: method.toUpperCase(), headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  const response = await handler(request, { params: Promise.resolve({ id }) });
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(validate(body), ajv.errorsText(validate.errors)).toBe(true);
  if (handler === oto.GET) {
    expect(validate({ data: { has_oto: false } })).toBe(true);
    expect(validate({ data: { has_oto: true } })).toBe(false);
  }
  delete (data.items ? body.data[0] : body.data)[field];
  expect(validate(body)).toBe(false);
});
