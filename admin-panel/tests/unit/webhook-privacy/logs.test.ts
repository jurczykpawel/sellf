/** Who reads a delivery body, and what stays hidden in it. */
import { randomUUID } from 'node:crypto';
import { call, deliveries, endpoint, makeAdmin, makeKey, session, sql, tag } from './shop';
import { beforeAll, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/v1/webhooks/logs/route';
import { WebhookService } from '@/lib/services/webhook-service';
import { PROTECTED_BUYER_KEYS } from '@/lib/webhooks/payload-customization';
import { WEBHOOK_MOCK_PAYLOADS } from '@/lib/webhooks/mock-payloads';
import { getScopeDescription, API_SCOPES } from '@/lib/api/api-keys';
import { retry } from './shop';

let admin: Awaited<ReturnType<typeof makeAdmin>>;
const keys: Record<string, string> = {};
beforeAll(async () => {
  admin = await makeAdmin();
  for (const scope of ['webhooks:read', 'users:read', 'payments:read']) {
    keys[scope] = (await makeKey(admin.adminId, [...new Set(['webhooks:read', scope])])).key;
  }
});

async function logs(as: string | null, endpointId: string) {
  session.sessionUser = as ? null : { id: admin.userId, email: admin.email };
  const answer = await call(GET, as, { path: `webhooks/logs?endpoint_id=${endpointId}` });
  session.sessionUser = null;
  expect(answer.status).toBe(200);
  return answer.body.data as Array<{ payload: any; response_body: string | null; status: string; attempt_count: number; duration_ms: number }>;
}
const read = async (endpointId: string) => (await logs(null, endpointId))[0];

describe('delivery body and the scope of the key', () => {
  it('shows payload and response_body only to keys that may read buyers, and to the panel', async () => {
    const hook = await endpoint(['access.granted']);
    await WebhookService.trigger('access.granted', { customer: { email: `b-${tag()}@example.com` } });
    const [narrow] = await logs(keys['webhooks:read'], hook.id);
    expect(narrow).toMatchObject({ payload: null, response_body: null, status: 'success', attempt_count: 1, http_status: 200, event_type: 'access.granted' });
    expect(narrow.duration_ms).toEqual(expect.any(Number));
    for (const as of [keys['users:read'], keys['payments:read'], null]) {
      const [row] = await logs(as, hook.id);
      expect(row.payload.data.customer.email).toContain('@example.com');
      expect(row.response_body).toBe('ok');
    }
  });

  it('describes the webhook scopes by what they give', () => {
    expect(getScopeDescription(API_SCOPES.WEBHOOKS_READ)).toBe('View webhook configuration and delivery status');
    expect(getScopeDescription(API_SCOPES.WEBHOOKS_WRITE)).toBe('Manage webhooks, which send buyer data to the address you set');
  });
});

/** Fields of the sample events that look like a link or a key and hold nothing private. */
const PUBLIC_FIELDS: Record<string, string> = {
  icon: 'product picture', imageUrl: 'product picture', thumbnailUrl: 'product picture', previewVideoUrl: 'product trailer',
  jwksUrl: 'public signing keys', crlUrl: 'public revocation list', payUrlExpiresAt: 'a date',
  source: 'address of the page or video where the lead form was sent',
};

describe('private buyer links', () => {
  it('every link, token or key field of the sample events is protected or listed as public', () => {
    const unlisted: string[] = [];
    const walk = (value: unknown, field: string, event: string) => {
      if (value && typeof value === 'object') { for (const [name, item] of Object.entries(value)) walk(item, Array.isArray(value) ? field : name, event); return; }
      if (typeof value !== 'string' || !(/url|link|token|key|secret/i.test(field) || /^https?:\/\//.test(value))) return;
      if (!PROTECTED_BUYER_KEYS.includes(field) && !PUBLIC_FIELDS[field]) unlisted.push(`${event}: ${field}`);
    };
    for (const [event, payload] of Object.entries(WEBHOOK_MOCK_PAYLOADS)) walk(payload, '', event);
    expect(unlisted).toEqual([]);
    expect(PROTECTED_BUYER_KEYS).toContain('event_online_url');
  });

  it.each([
    ['purchase.completed', 'buyerMail', 'event_online_url', false],
    ['order.invoice_issued', 'invoice', 'viewUrl', true],
    ['invoicing.issued', 'invoice', 'viewUrl', true],
    ['invoice.paid', 'invoice', 'hostedInvoiceUrl', true],
    ['invoice.paid', 'invoice', 'invoicePdfUrl', true],
  ])('%s: %s.%s is encrypted and hidden, the receiver gets it in full', async (event, group, field, keepsAnswer) => {
    const link = `https://private.example/${tag()}`;
    const hook = await endpoint([event]);
    await WebhookService.trigger(event, { [group]: { [field]: link } });
    const [row] = await deliveries(hook.id);
    await retry(row.id);
    expect(hook.receiver.requests.map(request => JSON.parse(request.raw).data[group][field])).toEqual([link, link]);
    expect(sql(`SELECT payload::text || coalesce(response_body,'') FROM public.webhook_logs WHERE id='${row.id}';`)).not.toContain(link);
    expect((await read(hook.id)).payload.data[group][field]).toBe('[REDACTED]');
    // The answer of the receiver is kept for the same events as before.
    expect((await deliveries(hook.id))[0].response_body).toBe(keepsAnswer ? 'ok' : null);
  });
});

describe('a copy of a protected value in an extra field', () => {
  const FIELDS = { kurs: '{{product.name}}', info: 'Zapłać: {{order.payUrl}}', nested: { list: ['{{reminder.participantsUrl}}'] }, klucz: '{{license.token}}' };

  it.each(['order.placed', 'license.issued', 'order.participants_needed'])('%s: hidden in the log, full for the receiver on every retry', async event => {
    const secret = `private-${tag()}`;
    const hook = await endpoint([event], { custom_payload_fields: FIELDS, payload_field_selection: ['product'] });
    const licenseId = event === 'license.issued' ? await issuedLicense() : undefined;
    await WebhookService.trigger(event, { product: { name: 'Kurs' }, order: { orderId: randomUUID(), payUrl: `https://a.example/?t=${secret}` },
      reminder: { participantsUrl: `https://b.example/?t=${secret}` }, license: { id: licenseId, token: secret }, customer: {} });
    const [row] = await deliveries(hook.id);
    for (let attempt = 0; attempt < 3; attempt++) await retry(row.id);
    expect(new Set(hook.receiver.requests.map(request => request.raw)).size).toBe(1);
    expect(hook.receiver.requests).toHaveLength(4);
    expect(hook.receiver.requests[3].raw).toContain(`Zapłać: https://a.example/?t=${secret}`);
    expect(sql(`SELECT payload::text FROM public.webhook_logs WHERE id='${row.id}';`)).not.toContain(secret);
    const shown = (await read(hook.id)).payload;
    expect(shown).toMatchObject({ kurs: 'Kurs', info: '[REDACTED]', nested: { list: ['[REDACTED]'] }, klucz: '[REDACTED]' });
    expect(JSON.stringify(shown)).not.toContain(secret);
  });

  it('reads and retries entries stored before this rule', async () => {
    const hook = await endpoint(['order.placed']);
    const id = sql(`INSERT INTO public.webhook_logs(endpoint_id,event_type,payload,status) VALUES('${hook.id}','order.placed','{"event":"order.placed","data":{"order":{"payUrl":"https://old.example/x"}}}','failed') RETURNING id;`);
    await retry(id);
    expect(JSON.parse(hook.receiver.requests[0].raw)).toEqual({ id, event: 'order.placed', data: { order: { payUrl: 'https://old.example/x' } } });
    expect((await read(hook.id)).payload.data.order.payUrl).toBe('[REDACTED]');
    expect(sql(`SELECT payload::text FROM public.webhook_logs WHERE id='${id}';`)).not.toContain('old.example');
  });
});

/** license.issued is completed from the stored license before it is sent. */
async function issuedLicense(): Promise<string> {
  const { makeProduct, cleanup } = await import('./shop');
  const product = await makeProduct();
  const id = sql(`INSERT INTO public.issued_licenses(product_id,order_id,license_key,email,kid,original_seller_id)
    VALUES('${product.id}','order-${tag()}','key-${tag()}','l-${tag()}@example.com','kid',gen_random_uuid()) RETURNING id;`);
  cleanup(() => sql(`DELETE FROM public.issued_licenses WHERE id='${id}'; DELETE FROM public.business_events WHERE payload->'licenseRow'->>'id'='${id}';`));
  return id;
}
