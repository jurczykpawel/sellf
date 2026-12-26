import { randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

import { GET as users } from '@/app/api/v1/users/route';
import { GET as user } from '@/app/api/v1/users/[id]/route';
import { GET as entries, DELETE as byProduct } from '@/app/api/v1/users/[id]/access/route';
import { GET as entry, PATCH as update, DELETE as revoke } from '@/app/api/v1/users/[id]/access/[accessId]/route';
import { GET as licenses, POST as issue } from '@/app/api/v1/licenses/route';
import { GET as license, DELETE as cancel } from '@/app/api/v1/licenses/[id]/route';
import { buildOpenApiSpec } from '@/lib/api/openapi/spec';

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), admin: vi.fn(), issue: vi.fn() }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: mocks.authenticate }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.admin, createPlatformClient: mocks.admin }));
vi.mock('@/lib/license-keys/request', async original => ({ ...await original<typeof import('@/lib/license-keys/request')>(), issueRequestedLicense: mocks.issue }));
vi.mock('@/lib/license/resolve', async original => ({ ...await original<typeof import('@/lib/license/resolve')>(), checkFeature: async () => true }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));

const spec = buildOpenApiSpec();
const ajv = new Ajv2020({ strict: false });
type Payload = { $ref?: string; items?: { $ref?: string } };
type Operation = { operationId: string; responses: Record<number, { content: {
  'application/json': { schema: { properties: { data: Payload } } }
} }> };

const cases = [
  ['list_users', users, 'stats', ''],
  ['list_users', users, 'email', '?sort_by=email'],
  ['list_users', users, 'last_sign_in_at', '?sort_by=last_sign_in_at'],
  ['get_user', user, 'product_access', ''],
  ['list_user_access', entries, 'product_id', ''],
  ['get_user_access', entry, 'user_id', ''],
  ['update_user_access', update, 'expires_at', ''],
  ['revoke_user_access', revoke, 'license_warning', ''],
  ['revoke_user_access_by_product', byProduct, 'access_revoked', ''],
  ['list_licenses', licenses, 'order', ''],
  ['issue_license', issue, 'emailPendingReason', ''],
  ['get_license', license, 'token', ''],
  ['revoke_license', cancel, 'revokedLicenses', ''],
] as const;

it.each(cases)('%s documents and requires fields on route responses', async (name, handler, field, query) => {
  const id = randomUUID();
  const accessId = randomUUID();
  const productId = randomUUID();
  const email = id + '@example.test';
  const now = new Date().toISOString();
  const access = { id: accessId, user_id: id, product_id: productId, product_slug: productId, product_name: 'Course',
    product_description: null, product_price: 10, product_currency: 'USD', product_icon: null, product_is_active: true,
    access_created_at: now, access_granted_at: now, access_expires_at: null, access_duration_days: null };
  const rows: Record<string, object> = {
    user_product_access: access, user_product_access_detailed: access,
    user_access_stats: { user_id: id, email, user_created_at: now, email_confirmed_at: null, last_sign_in_at: null,
      raw_user_meta_data: {}, total_products: 1, total_value: 10, last_access_granted_at: now, first_access_granted_at: now },
    issued_licenses: { id, product_id: productId, products: null, product_name: null, email, order_id: randomUUID(),
      kid: 'key', issued_at: now, expires_at: null, revoked_at: null, revoked_by_dispute_id: null,
      issuance_source: 'api', license_domain: null, original_seller_id: randomUUID(), license_key: 'fixture' },
  };
  const chain = () => vi.fn().mockReturnThis();
  const from = (table: string) => ({
    select: chain(), eq: chain(), order: chain(), limit: chain(), in: chain(), is: chain(), or: chain(),
    data: [rows[table]], count: 1, single: () => ({ data: rows[table] }),
    maybeSingle: () => ({ data: handler === update && table === 'issued_licenses' ? null : rows[table] }),
  });
  const rpc = () => ({ data: [{ id, changed: true }], single: () => ({ data: access }) });
  mocks.admin.mockReturnValue({ from, rpc });
  mocks.authenticate.mockResolvedValue({ supabase: { from, rpc }, method: 'api_key', apiKey: { id }, admin: { userId: id },
    scopes: name.includes('license') ? ['licenses:read', 'licenses:write'] : ['users:read', 'users:write'] });
  mocks.issue.mockResolvedValue({ ok: true, license: { id, emailSent: false, emailPending: false, emailRetryAt: null, emailPendingReason: null } });

  const [path, method, op] = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods as Record<string, Operation>).map(([method, op]) => [path, method, op] as const))
    .find(([, , op]) => op.operationId === name)!;
  const url = 'http://localhost/api/v1' + path.replace('{id}', id).replace('{accessId}', accessId)
    + (handler === byProduct ? '?product_id=' + productId : query);
  const input = handler === issue ? { productId, email } : handler === update ? { access_duration_days: 30 } : undefined;
  const invoke = (target: string) => handler(new NextRequest(target, { method: method.toUpperCase(),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }), { params: Promise.resolve({ id, accessId }) });
  const response = await invoke(url);
  const status = handler === issue ? 201 : 200;
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  if (handler === revoke || handler === byProduct) {
    const empty = await invoke(url + (url.includes('?') ? '&' : '?') + 'revoke_license=false');
    expect(empty.status).toBe(204);
    expect(await empty.text()).toBe('');
    expect(op.responses[204]).not.toHaveProperty('content');
  }
  const schema = op.responses[status].content['application/json'].schema;
  const payload = schema.properties.data;
  const ref = (payload.items ?? payload).$ref;
  expect(ref).toBeDefined();
  expect(spec.components.schemas[ref!.split('/').pop()!].properties).toHaveProperty(field);
  const validate = ajv.compile({ ...schema, components: spec.components });
  expect(validate(body), ajv.errorsText(validate.errors)).toBe(true);
  const record = Array.isArray(body.data) ? body.data[0] : body.data;
  if (handler === license || handler === licenses) expect(record).toMatchObject({ email: null, order: null });
  delete record[field];
  expect(validate(body)).toBe(false);
  expect(validate.errors).toContainEqual(expect.objectContaining({ keyword: 'required', params: { missingProperty: field } }));
});
