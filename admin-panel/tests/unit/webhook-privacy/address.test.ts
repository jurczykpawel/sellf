/** Stored headers belong to the address they were given for; small input rules of the same routes. */
import { randomUUID } from 'node:crypto';
import { call, db, deliveries, endpoint, license, makeAdmin, makeKey, SECRET, sql, tag } from './shop';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PATCH } from '@/app/api/v1/webhooks/[id]/route';
import { POST as create } from '@/app/api/v1/webhooks/route';
import { POST as archive } from '@/app/api/v1/webhooks/logs/[logId]/archive/route';
import { WebhookService } from '@/lib/services/webhook-service';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { encryptHeaderMap, decryptHeaderMap } from '@/lib/webhooks/custom-headers';
import { webhookReceiver } from '../../helpers/webhook-receiver';

let key: string;
beforeAll(async () => { key = (await makeKey((await makeAdmin()).adminId, ['webhooks:write'])).key; });
beforeEach(() => { license.licensed = true; });

const patch = (id: string, body: unknown, as: string | null = key) => call(PATCH, as, { method: 'PATCH', id, body });
const stored = async (id: string) => (await (await db()).from('webhook_endpoints').select('url, events, custom_headers_encrypted').eq('id', id).single()).data!;
const HEADERS = { Authorization: 'Bearer crm' };
const elsewhere = () => `https://hook.eu1.make.example/${tag()}`;

describe('a new address takes headers given again', () => {
  it('refuses a new url without custom_headers and keeps both', async () => {
    const hook = await endpoint(['test.event'], {}, HEADERS);
    for (const url of [elsewhere(), `${hook.url}-neighbour`]) {
      const answer = await patch(hook.id, { url });
      expect(answer.status).toBe(400);
      expect(answer.body.error).toMatchObject({ code: 'INVALID_INPUT', details: { custom_headers: ['required_on_url_change'] } });
    }
    expect((await patch(hook.id, { url: elsewhere(), product_filter_mode: 'all' })).status).toBe(400);
    const row = await stored(hook.id);
    expect(row.url).toBe(hook.url);
    expect(await decryptHeaderMap(row.custom_headers_encrypted)).toEqual(HEADERS);
  });

  it('delivers the headers given with the new url to the new address', async () => {
    const hook = await endpoint(['order.placed'], {}, HEADERS);
    const next = await webhookReceiver(SECRET);
    try {
      expect((await patch(hook.id, { url: `${next.url}/moved`, custom_headers: { Authorization: 'Bearer new' } })).status).toBe(200);
      await WebhookService.trigger('order.placed', { order: { orderId: randomUUID() } });
      expect(next.requests.map(request => request.headers.authorization)).toEqual(['Bearer new']);
      expect(hook.receiver.requests).toHaveLength(0);
    } finally { await next.close(); }
  });

  it('saves a new url with custom_headers null, also without a Pro license', async () => {
    const hook = await endpoint(['test.event'], {}, HEADERS);
    license.licensed = false;
    expect((await patch(hook.id, { url: elsewhere(), custom_headers: null })).status).toBe(200);
    expect((await stored(hook.id)).custom_headers_encrypted).toBeNull();
  });

  it('keeps the headers when the same url comes back with other changes', async () => {
    const hook = await endpoint(['test.event'], {}, HEADERS);
    expect((await patch(hook.id, { url: hook.url, events: ['order.placed'] })).status).toBe(200);
    expect(await decryptHeaderMap((await stored(hook.id)).custom_headers_encrypted)).toEqual(HEADERS);
  });

  it('changes the url of a webhook without headers as before', async () => {
    const hook = await endpoint(['test.event']);
    const url = elsewhere();
    expect((await patch(hook.id, { url })).status).toBe(200);
    expect((await stored(hook.id)).url).toBe(url);
  });

  it('clears unchanged headers in the database when the url changes, and keeps new ones', async () => {
    const hook = await endpoint(['test.event'], {}, HEADERS);
    const client = await db();
    const fresh = await encryptHeaderMap(HEADERS);
    await client.from('webhook_endpoints').update({ url: elsewhere(), custom_headers_encrypted: fresh }).eq('id', hook.id);
    expect((await stored(hook.id)).custom_headers_encrypted).toBe(fresh);
    await client.from('webhook_endpoints').update({ url: elsewhere() }).eq('id', hook.id);
    expect((await stored(hook.id)).custom_headers_encrypted).toBeNull();
  });
});

describe('small rules of the same routes', () => {
  it('refuses a url that is not text', async () => {
    const hook = await endpoint(['test.event']);
    for (const url of [5, ['https://a.example'], { href: 'x' }, null]) {
      expect((await patch(hook.id, { url })).status).toBe(400);
      expect((await call(create, key, { method: 'POST', body: { url, events: ['order.placed'] } })).status).toBe(400);
    }
    expect((await stored(hook.id)).url).toBe(hook.url);
  });

  it('archives failed and permanently_failed deliveries only', async () => {
    const hook = await endpoint(['test.event']);
    const statuses = { failed: 200, permanently_failed: 200, success: 409, pending_retry: 409, retried: 409, archived: 409 };
    for (const [status, expected] of Object.entries(statuses)) {
      const id = sql(`INSERT INTO public.webhook_logs(endpoint_id,event_type,payload,status) VALUES('${hook.id}','test.event','{}','${status}') RETURNING id;`);
      const answer = await call((request: never) => archive(request, { params: Promise.resolve({ logId: id }) }), key, { method: 'POST' });
      expect([status, answer.status]).toEqual([status, expected]);
    }
    expect((await deliveries(hook.id)).map(row => row.status).sort()).toEqual(['archived', 'archived', 'archived', 'pending_retry', 'retried', 'success']);
  });

  it('answers an unknown connection failure with a fixed sentence and logs the full text', async () => {
    const hook = await endpoint(['test.event']);
    const logged: string[] = [];
    const errors = console.error;
    console.error = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
    try {
      // Port 1 is on the forbidden list of the HTTP client: an error no fixed sentence covers.
      const result = await WebhookDispatcher.dispatch({ id: hook.id, url: 'http://crm.internal.example:1/hook', secret: SECRET }, 'test.event', {}, { attemptCount: 1 });
      expect(result.errorMessage).toBe('The connection to the endpoint failed.');
      expect(logged.join('\n')).toContain('bad port');
    } finally { console.error = errors; }
  });
});
