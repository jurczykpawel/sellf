/** A test delivery applies payload customization under the same license rule as a real one. */
import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ licensed: false, sent: null as null | { headers: Record<string, string>; payload: Record<string, unknown> } }));
vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => m.licensed }));
vi.mock('undici', () => ({ fetch: async (_url: string, init: { headers: Record<string, string>; body: string }) => {
  m.sent = { headers: init.headers, payload: JSON.parse(init.body) }; return new Response('ok'); } }));
vi.mock('@/lib/security/safe-fetch', async original => ({ ...await original<object>(), getSsrfSafeAgent: () => undefined }));
vi.mock('@/lib/validations/webhook', () => ({ validateWebhookUrlAsync: async () => ({ valid: true }) }));
vi.mock('@/lib/webhooks/custom-headers', () => ({ decryptHeaderMap: async () => ({ Authorization: 'Bearer own' }) }));
vi.mock('@/lib/services/webhook-queue/supabase-queue', () => ({ SupabaseWebhookQueue: class { async enqueue() { return {}; } async markDelivered() {} async markPermanentlyFailed() {} } }));
import { WebhookService } from '@/lib/services/webhook-service';

const endpoint = { id: 'e', url: 'https://example.com', secret: 'whsec_x', custom_headers_encrypted: 'enc', custom_payload_fields: { extra: 'yes' }, payload_field_selection: null };
const client = { rpc: async () => ({ data: [endpoint], error: null }),
  from: () => { const q = { select: () => q, eq: () => q, single: async () => ({ data: endpoint, error: null }) }; return q; } };
beforeEach(() => { m.sent = null; });

it('sends the plain body and no custom headers without the license', async () => {
  m.licensed = false;
  await WebhookService.testEndpoint('e', 'purchase.completed', client as never);
  expect(m.sent!.payload).not.toHaveProperty('extra');
  expect(m.sent!.headers).not.toHaveProperty('Authorization');
});
it('sends the endpoint as configured with the license', async () => {
  m.licensed = true;
  await WebhookService.testEndpoint('e', 'purchase.completed', client as never);
  expect(m.sent!.payload).toHaveProperty('extra', 'yes');
  expect(m.sent!.headers).toHaveProperty('Authorization', 'Bearer own');
});
