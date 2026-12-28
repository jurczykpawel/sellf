import { randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { buildOpenApiSpec } from '@/lib/api/openapi/spec';
import { GET as list_webhooks } from '@/app/api/v1/webhooks/route';
import { POST as create_webhook } from '@/app/api/v1/webhooks/route';
import { GET as get_webhook } from '@/app/api/v1/webhooks/[id]/route';
import { PATCH as update_webhook } from '@/app/api/v1/webhooks/[id]/route';
import { POST as rotate_webhook_secret } from '@/app/api/v1/webhooks/[id]/rotate-secret/route';
import { POST as test_webhook } from '@/app/api/v1/webhooks/[id]/test/route';
import { GET as list_webhook_logs } from '@/app/api/v1/webhooks/logs/route';
import { POST as retry_webhook_log } from '@/app/api/v1/webhooks/logs/[logId]/retry/route';
import { POST as force_retry_webhook_log } from '@/app/api/v1/webhooks/logs/[logId]/force-retry/route';
import { POST as cancel_webhook_log } from '@/app/api/v1/webhooks/logs/[logId]/cancel/route';
import { POST as replay_webhook_log } from '@/app/api/v1/webhooks/logs/[logId]/replay/route';
import { POST as archive_webhook_log } from '@/app/api/v1/webhooks/logs/[logId]/archive/route';
import { GET as list_abandoned_webhook_events } from '@/app/api/v1/webhooks/events/route';
import { POST as retry_webhook_event } from '@/app/api/v1/webhooks/events/[eventId]/retry/route';

const { authenticate, admin, secret } = vi.hoisted(() => ({
  authenticate: vi.fn(), admin: vi.fn(), secret: 'whsec_fictional_test_only_1234',
}));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: admin }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: vi.fn() }));
vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
vi.mock('@/lib/validations/webhook', async original => ({
  ...await original<typeof import('@/lib/validations/webhook')>(), validateWebhookUrlForSave: async () => ({ valid: true }),
}));
vi.mock('@/lib/webhooks/signing-secret', async original => ({
  ...await original<typeof import('@/lib/webhooks/signing-secret')>(),
  generateWebhookSecret: () => secret, encryptWebhookSecret: async () => 'stored',
}));
vi.mock('@/lib/services/webhook-service', () => ({ WebhookService: {
  testEndpoint: async () => ({ success: true, status: 204, error: null }),
  retry: async () => ({ success: false, status: 0, error: 'Unavailable' }),
} }));
vi.mock('@/lib/services/webhook-queue/supabase-queue', () => ({
  SupabaseWebhookQueue: class { cancel() {} replay() {} forceRetryNow() {} },
}));

const spec = buildOpenApiSpec();
const ajv = new Ajv2020({ strict: false });
type Shape = { $ref?: string; items?: Shape; properties?: Record<string, Shape> };
type Operation = { operationId: string; responses: Record<number, { content: {
  'application/json': { schema: Shape }
} }> };
const cases = [
  ['list_webhooks', list_webhooks, 'custom_header_names'],
  ['create_webhook', create_webhook, 'secret'],
  ['get_webhook', get_webhook, 'has_custom_headers'],
  ['update_webhook', update_webhook, 'secret'],
  ['rotate_webhook_secret', rotate_webhook_secret, 'secret'],
  ['test_webhook', test_webhook, 'http_status'],
  ['list_webhook_logs', list_webhook_logs, 'endpoint_url_changed'],
  ['retry_webhook_log', retry_webhook_log, 'error'],
  ['force_retry_webhook_log', force_retry_webhook_log, 'status'],
  ['cancel_webhook_log', cancel_webhook_log, 'status'],
  ['replay_webhook_log', replay_webhook_log, 'status'],
  ['archive_webhook_log', archive_webhook_log, 'archived'],
  ['list_abandoned_webhook_events', list_abandoned_webhook_events, 'attempts'],
  ['retry_webhook_event', retry_webhook_event, 'status'],
] as const;

it.each(cases)('%s documents and requires fields on the real response', async (name, handler, required) => {
  const id = randomUUID();
  const now = new Date().toISOString();
  const input = { url: 'https://' + id + '.test', events: ['purchase.completed'] };
  const base = { id, ...input, description: null, is_active: true, product_filter_mode: 'all',
    created_at: now, updated_at: now, secret };
  const endpoint = handler === update_webhook ? base : { ...base, custom_headers_encrypted: null,
    custom_payload_fields: null, payload_field_selection: null };
  const status = handler === retry_webhook_log ? 'failed' : handler === replay_webhook_log ? 'permanently_failed' : 'pending_retry';
  const event = { id, event_type: input.events[0], product_id: null, created_at: now, attempts: 2, last_error: null, abandoned_at: now };
  const log = { id, endpoint_id: null, endpoint: null, event_type: event.event_type, payload: {}, http_status: null,
    response_body: null, error_message: null, duration_ms: null, status, attempt_count: 1, max_attempts: 3,
    next_retry_at: now, failed_permanently_at: null, created_at: now };
  const from = (table: string) => {
    const row = table === 'webhook_logs' ? log : table === 'business_events' ? event : endpoint;
    return {
      data: table === 'webhook_endpoint_products' ? [] : [row], single: async () => ({ data: row }),
      ...Object.fromEntries(['select','eq','in','order','limit','is','not','insert','update'].map(key => [key, vi.fn().mockReturnThis()])),
    };
  };
  const supabase = { from, rpc: async () => ({ data: true }) };
  admin.mockReturnValue(supabase);
  authenticate.mockResolvedValue({ supabase, method: 'api_key', apiKey: { id }, admin: { userId: id }, scopes: ['webhooks:read'] });

  const [path, method, op] = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods as Record<string, Operation>).map(([method, op]) => [path, method, op] as const))
    .find(([, , op]) => op.operationId === name)!;
  const code = handler === create_webhook ? 201 : 200;
  const schema = op.responses[code].content['application/json'].schema;
  const data = schema.properties!.data;
  const ref = (data.items ?? data).$ref;
  expect(ref).toBeDefined();
  const component = spec.components.schemas[ref!.split('/').pop()!] as Shape;
  expect((component.items ?? component).properties).toHaveProperty(required);
  const validate = ajv.compile({ ...schema, components: spec.components });
  const body = handler === create_webhook ? input : handler === update_webhook ? { description: null } : undefined;
  const request = new NextRequest('http://localhost/api/v1' + path.replace(/\{\w+\}/, id),
    { method: method.toUpperCase(), body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const response = await handler(request, { params: Promise.resolve({ id, logId: id, eventId: id }) });
  const json = await response.json();
  expect(response.status, JSON.stringify(json.error)).toBe(code);
  expect(validate(json), ajv.errorsText(validate.errors)).toBe(true);
  const item = Array.isArray(json.data) ? json.data[0] : json.data;
  if (required === 'secret' || handler === list_webhooks || handler === get_webhook) {
    expect(item.secret).toBe(handler === create_webhook || handler === rotate_webhook_secret ? secret : 'whsec_…1234');
  }
  delete item[required];
  expect(validate(json)).toBe(false);
});
