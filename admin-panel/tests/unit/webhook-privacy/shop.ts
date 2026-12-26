/**
 * Webhook tests on the real database: real routes and delivery to an owned local receiver.
 * Import this file first. REQUIRES: Supabase running locally.
 */
import { vi } from 'vitest';
import { cleanup, db, sql, tag } from '../api-key-scopes/shop';
import { webhookReceiver } from '../../helpers/webhook-receiver';
import { encryptHeaderMap } from '@/lib/webhooks/custom-headers';

export * from '../api-key-scopes/shop';

const hoisted = vi.hoisted(() => ({ licensed: true }));
export const license = hoisted;
vi.mock('@/lib/license/resolve', async original => ({ ...await original<typeof import('@/lib/license/resolve')>(), checkFeature: async () => hoisted.licensed }));
// The receiver listens on this machine, so the public-address rules are replaced for the whole file.
vi.mock('@/lib/security/safe-fetch', async original => ({ ...await original<typeof import('@/lib/security/safe-fetch')>(), getSsrfSafeAgent: () => undefined }));
vi.mock('@/lib/validations/webhook', async original => ({ ...await original<typeof import('@/lib/validations/webhook')>(),
  validateWebhookUrlAsync: async () => ({ valid: true }), validateWebhookUrlForSave: async () => ({ valid: true }) }));

export const SECRET = `whsec_${'ab'.repeat(32)}`;

/** A receiver and an endpoint of its own that sends to it. */
export async function endpoint(events: string[], fields: Record<string, unknown> = {}, headers?: Record<string, string>) {
  const receiver = await webhookReceiver(SECRET);
  const { data, error } = await (await db()).from('webhook_endpoints').insert({ url: `${receiver.url}/${tag()}`, secret: SECRET, events,
    ...(headers ? { custom_headers_encrypted: await encryptHeaderMap(headers) } : {}), ...fields } as never).select('id, url').single();
  if (error) throw error;
  const id = data.id as string;
  cleanup(async () => { sql(`DELETE FROM public.webhook_logs WHERE endpoint_id='${id}'; DELETE FROM public.webhook_endpoints WHERE id='${id}';`); await receiver.close(); });
  return { id, url: data.url as string, receiver };
}

export async function deliveries(endpointId: string) {
  const { data, error } = await (await db()).from('webhook_logs').select('id, event_type, payload, response_body, status').eq('endpoint_id', endpointId).order('created_at');
  if (error) throw error;
  return data;
}

/** Makes one stored delivery due and runs the retry worker. */
export async function retry(deliveryId: string) {
  sql(`UPDATE public.webhook_logs SET status='pending_retry', next_retry_at='1970-01-01' WHERE id='${deliveryId}';`);
  const { handleWebhookDeliveriesRetry } = await import('@/app/api/cron/webhook-deliveries');
  await handleWebhookDeliveriesRetry();
}
