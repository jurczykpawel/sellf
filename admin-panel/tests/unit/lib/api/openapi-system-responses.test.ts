import { randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildOpenApiSpec } from '@/lib/api/openapi/spec';
import { GET as dashboard } from '@/app/api/v1/analytics/dashboard/route';
import { GET as revenue } from '@/app/api/v1/analytics/revenue/route';
import { GET as top } from '@/app/api/v1/analytics/top-products/route';
import { GET as attribution } from '@/app/api/v1/analytics/attribution/route';
import { PATCH as integrations } from '@/app/api/v1/integrations/route';
import { GET as status } from '@/app/api/v1/system/status/route';
import { GET as check } from '@/app/api/v1/system/update-check/route';
import { GET as progress } from '@/app/api/v1/system/upgrade-status/route';
import { GET as list, POST as create } from '@/app/api/v1/api-keys/route';
import { GET as detail, PATCH as update, DELETE as revoke } from '@/app/api/v1/api-keys/[id]/route';
import { POST as rotate } from '@/app/api/v1/api-keys/[id]/rotate/route';

const id = randomUUID();
const now = new Date().toISOString();
const key = { id, name: id, scopes: ['products:read'], key_prefix: 'fake', rate_limit_per_minute: null,
  expires_at: null, created_at: now, is_active: true, revoked_at: null, rotation_grace_until: null,
  last_used_at: null, last_used_ip: null, usage_count: 0, revoked_reason: null };
const results: Record<string, unknown> = {
  get_revenue_groups: [{ product_id: id, currency: 'PLN', amount: 500, refunded_amount: 0,
    status: 'completed', created_at: now, transaction_count: 1 }],
  get_attribution_report: [{ currency: 'PLN', orders: 1, paid_orders: 1, free_orders: 0, customers: 1,
    gross: 5, refunded: 0, net: 5, net_per_customer: 5, avg_days_to_purchase: null, source: null }],
  update_integrations_config: { success: true, id: 1, updated_at: now, changed_fields: ['gtm_ss_enabled'] },
};
let partialRotation = false;
let emptyRanking = false;
const db = {
  rpc: async (name: string) => ({ data: emptyRanking && name === 'get_revenue_groups' ? [] : results[name] }),
  from: () => {
    let row = {};
    return {
      select(columns: string) {
        row = Object.fromEntries(Object.entries(key).filter(([field]) => columns.trim().split(/,\s*/).includes(field)));
        return this;
      },
      eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(),
      update() {
        return partialRotation ? { eq: () => ({ error: 'fixture' }) } : this;
      }, count: 1, single: async () => ({ data: row }),
      order: async () => ({ data: [row] }), in: async () => ({ data: [{ id, price: 5 }] }),
    };
  },
};
vi.mock('@/lib/api', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api')>(),
  authenticate: async () => ({ supabase: db, admin: { userId: id }, scopes: ['*'] }),
  generateApiKey: () => ({ plaintext: 'fake-' + id, hash: 'fake', prefix: 'fake' }),
}));
vi.mock('@/lib/supabase/admin', () => ({ createPlatformClient: () => db }));
vi.mock('@/lib/supabase/server', () => ({ createClient: () => db }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: async () => ({ user: { id }, role: 'owner' }) }));
vi.mock('@/lib/api/api-key-audit', () => ({ logApiKeyAuditEvent: vi.fn() }));
vi.mock('@/lib/license/resolve', () => ({ resolveCurrentTier: () => 'pro' }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: () => true }));
vi.mock('@/lib/system/upgrade-runtime-server', () => ({ getUpgradeCapability: () => ({ runtime: 'manual', mode: 'manual' }) }));

beforeEach(() => {
  vi.stubEnv('SELLF_UPDATE_CHECK_URL', 'https://release.test/latest');
  vi.stubGlobal('fetch', async () => Response.json({ tag_name: '2026.12.1' }));
});

afterEach(() => {
  partialRotation = emptyRanking = false;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const spec = buildOpenApiSpec();
const ajv = new Ajv2020({ strict: false });
type Operation = { operationId: string; responses: Record<number, { content: { 'application/json': {
  schema: { properties: { data: { $ref?: string } } }
} } }> };
const cases = [
  ['get_dashboard', dashboard, undefined, 'revenue'],
  ['get_revenue', revenue, undefined, 'summary'],
  ['get_top_products', top, undefined, 'products'],
  ['get_purchase_attribution', attribution, undefined, 'rows'],
  ['update_integrations', integrations, { gtm_ss_enabled: false }, 'changed_fields'],
  ['get_system_status', status, undefined, 'counts'],
  ['check_for_update', check, undefined, 'update_available'],
  ['get_upgrade_status', progress, undefined, 'step'],
  ['list_api_keys', list, undefined, 'status'],
  ['create_api_key', create, { name: id, scopes: key.scopes }, 'key'],
  ['get_api_key', detail, undefined, 'last_used_ip'],
  ['update_api_key', update, { name: id }, 'is_active'],
  ['revoke_api_key', revoke, undefined, 'revoked'],
  ['rotate_api_key', rotate, {}, 'new_key'],
  ['rotate_api_key', rotate, {}, 'old_key', 'partial'],
  ['get_top_products', top, undefined, 'products', 'empty'],
] as const;

it.each(cases)('%s describes the route and rejects a missing field', async (name, handler, input, required, variant) => {
  partialRotation = variant === 'partial';
  emptyRanking = variant === 'empty';
  if (partialRotation) vi.spyOn(console, 'error').mockImplementation(() => {});
  const [path, method, op] = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods as Record<string, Operation>).map(([method, op]) => [path, method, op] as const))
    .find(([, , op]) => op.operationId === name)!;
  const url = 'http://localhost/api/v1' + path.replace('{id}', id) + (handler === progress ? '?token=' + id : '');
  const request = new NextRequest(url, { method: method.toUpperCase(),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  const response = await handler(request, { params: Promise.resolve({ id }) });
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(partialRotation ? 207 : handler === create || handler === rotate ? 201 : 200);
  if (partialRotation) expect(body.data._warnings).toHaveLength(1);
  if (emptyRanking) expect(body.data.products).toEqual([]);
  const schema = op.responses[response.status].content['application/json'].schema;
  const ref = schema.properties.data.$ref;
  expect(ref).toBeDefined();
  const component = spec.components.schemas[ref!.split('/').pop()!];
  const item = handler === list ? component.items as typeof component : component;
  expect(item.properties).toHaveProperty(required);
  const validate = ajv.compile({ ...schema, components: spec.components });
  expect(validate(body), ajv.errorsText(validate.errors)).toBe(true);
  delete (handler === list ? body.data[0] : body.data)[required];
  expect(validate(body)).toBe(false);
});
