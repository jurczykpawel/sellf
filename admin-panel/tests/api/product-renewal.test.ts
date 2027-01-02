import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createClient } from '@supabase/supabase-js';
import { afterAll, expect, it } from 'vitest';
import { API_URL, createTestApiKey, get, patch, post } from './setup';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const slugs: string[] = [];
const defaults = { renewal_enabled: false, renewal_after_sale: false, renewal_price: null, renewal_duration_days: null };
const settings = { renewal_enabled: true, renewal_after_sale: true, renewal_price: 49, renewal_duration_days: 14 };
interface ResponseBody {
  data: { id: string; updated_at: string; slug: string };
  error: { code: string; details: Record<string, string[]> };
}
function recording() {
  const slug = 'recording-' + crypto.randomUUID();
  slugs.push(slug);
  return { slug, name: slug, price: 0, currency: 'PLN', auto_grant_duration_days: 30 };
}

afterAll(async () => {
  const { error } = await db.from('products').delete().in('slug', slugs);
  if (error) throw error;
});

it('creates private defaults and checks the product version on each renewal setting', async () => {
  const created = await post<ResponseBody>('/api/v1/products', recording());
  expect(created.status).toBe(201);
  expect(created.data.data).toMatchObject(defaults);
  const { id, updated_at } = created.data.data;
  const path = '/api/v1/products/' + id;
  for (const [field, value] of Object.entries(settings)) {
    const refused = await patch<ResponseBody>(path, { [field]: value });
    expect(refused.status).toBe(400);
    expect(refused.data.error.details.expected_updated_at).toEqual(['required']);
  }
  const enabled = await patch<ResponseBody>(path, { ...settings, expected_updated_at: updated_at });
  expect(enabled.data.data).toMatchObject(settings);
  expect((await patch(path, { renewal_enabled: false, expected_updated_at: updated_at })).status).toBe(409);
  expect((await get<ResponseBody>(path)).data.data).toMatchObject(settings);
  const reset = await patch<ResponseBody>(path, { price: 79, renewal_price: null, renewal_duration_days: null,
    expected_updated_at: enabled.data.data.updated_at });
  expect(reset.data.data).toMatchObject({ renewal_price: null, renewal_duration_days: null, renewal_enabled: true });
});

it('reports the missing price for a free product', async () => {
  const refused = await post<ResponseBody>('/api/v1/products', { ...recording(), renewal_enabled: true });
  expect(refused.status).toBe(400);
  expect(refused.data.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { renewal_price: expect.any(Array) } });
});

it('checks merged fields even on base-only edits and ignores stored settings after disabling', async () => {
  const created = await post<ResponseBody>('/api/v1/products', { ...recording(), ...settings });
  expect(created.data.data).toMatchObject(settings);
  const { id, updated_at } = created.data.data;
  const path = '/api/v1/products/' + id;
  for (const [edit, field] of [
    [{ currency: 'JPY' }, 'renewal_price'], [{ auto_grant_duration_days: null }, 'auto_grant_duration_days'],
    [{ auto_grant_duration_days: 0 }, 'auto_grant_duration_days'], [{ auto_grant_duration_days: 3651 }, 'auto_grant_duration_days'],
    [{ product_type: 'subscription', recurring_price: 20, billing_interval: 'month', billing_interval_count: 1 }, 'renewal_enabled'],
    [{ renewal_price: null, expected_updated_at: updated_at }, 'renewal_price'],
  ] as const) {
    const result = await patch<ResponseBody>(path, edit);
    expect(result.status).toBe(400);
    expect(result.data.error.details[field]).toBeDefined();
    expect((await get<ResponseBody>(path)).data.data).toMatchObject({ updated_at, ...settings });
  }
  expect((await patch(path, { expected_updated_at: updated_at, renewal_enabled: false })).status).toBe(200);
  expect((await patch(path, { currency: 'JPY', auto_grant_duration_days: null })).status).toBe(200);
});

it('refuses enabling renewal on a subscription without changing the product', async () => {
  const subscription = { ...recording(), product_type: 'subscription', recurring_price: 49, billing_interval: 'month' };
  const created = await post<ResponseBody>('/api/v1/products', subscription);
  expect(created.status).toBe(201);
  const { id, updated_at } = created.data.data;
  const path = '/api/v1/products/' + id;
  const result = await patch<ResponseBody>(path, { expected_updated_at: updated_at, ...settings });
  expect(result.status).toBe(400);
  expect(result.data.error.details.renewal_enabled).toBeDefined();
  expect((await get<ResponseBody>(path)).data.data).toMatchObject({ updated_at, ...defaults });
});

it('reports a stale version if a base edit changed the renewal conditions', async () => {
  const created = await post<ResponseBody>('/api/v1/products', { ...recording(), price: 79 });
  const { id, updated_at } = created.data.data;
  const path = '/api/v1/products/' + id;
  expect((await patch(path, { price: 0 })).status).toBe(200);
  const result = await patch<ResponseBody>(path, { expected_updated_at: updated_at, renewal_enabled: true });
  expect(result.status).toBe(409);
  expect(result.data.error.details.reason).toEqual(['stale_product']);
});

it('keeps settings off the public product API and product page', async () => {
  const product = { ...recording(), ...settings, price: 79 };
  const created = await post<ResponseBody>('/api/v1/products', product);
  expect(created.data.data).toMatchObject(settings);
  for (const path of ['/api/public/products/', '/en/p/']) {
    const response = await fetch(API_URL + path + product.slug);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain(product.slug);
    // The page also carries translations under the same key names; a leaked setting is a key with a non-string value.
    for (const key of Object.keys(settings)) expect(text).not.toMatch(new RegExp(key + String.raw`\\*":(?!\\*")`));
  }
});

it('creates, reads and updates renewal settings through MCP', async () => {
  const client = new Client({ name: 'sellf-renewal', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(API_URL + '/api/mcp'), {
    requestInit: { headers: { authorization: 'Bearer ' + await createTestApiKey() } },
  }));
  async function call(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBeFalsy();
    return (JSON.parse((result.content as Array<{ text: string }>)[0].text) as ResponseBody).data;
  }
  try {
    const product = await call('create_product', { body: { ...recording(), ...settings } });
    expect(product).toMatchObject(settings);
    const { id, updated_at } = await call('get_product', { id: product.id });
    expect(await call('update_product', { id, body: { expected_updated_at: updated_at, renewal_price: 59 } }))
      .toMatchObject({ ...settings, renewal_price: 59 });
    expect(await call('get_product', { id })).toMatchObject({ ...settings, renewal_price: 59 });
  } finally {
    await client.close();
  }
});

it.each([{ sale_quantity_sold: 1 }, { sale_price_until: '2020-01-01T00:00:00Z' }])(
  'refuses an unchargeable inherited sale price after the sale is over %j', async over => {
    const created = await post<ResponseBody>('/api/v1/products',
      { ...recording(), price: 79, sale_price: 55, sale_quantity_limit: 1, renewal_enabled: true });
    const { id } = created.data.data;
    expect((await db.from('products').update(over).eq('id', id)).error).toBeNull();
    const result = await patch<ResponseBody>('/api/v1/products/' + id, { sale_price: 1.5 });
    expect(result.status).toBe(400);
    expect(result.data.error.details.renewal_price).toBeDefined();
  });
