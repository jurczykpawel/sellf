/**
 * Course over API v1 and MCP: GET/PATCH /api/v1/products/{id}/course and the product version on
 * ordinary saves. Every test makes its own product.
 * Run: bun run test:api (requires dev server + supabase running)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { course, flat, LANGS } from '../unit/course/fixture';
import { API_URL, createScopedApiKey, createTestApiKey, deleteScopedApiKey, get, getWithKey, patch, post } from './setup';
import type { ProductContentConfig } from '@/types';

const db = createClient(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const created: string[] = [];
const scopedKeys: string[] = [];
const clients: Client[] = [];

type Body = { data?: any; error?: { code: string; message: string; details?: Record<string, string[]> } };
const read = (id: string) => get<Body>(`/api/v1/products/${id}/course`);
const write = (id: string, expected_updated_at: unknown, ops: unknown) => patch<Body>(`/api/v1/products/${id}/course`, { expected_updated_at, ops });

async function product(content_config: object, extra: Record<string, unknown> = {}): Promise<string> {
  const slug = `w523-${crypto.randomUUID()}`;
  const result = await db.from('products').insert({ name: slug, slug, description: 'w523', price: 10, currency: 'PLN',
    is_active: false, content_delivery_type: 'content', content_config, ...extra }).select('id').single();
  if (result.error) throw result.error;
  created.push(result.data.id);
  return result.data.id;
}
async function row(id: string) {
  const result = await db.from('products').select('name,updated_at,content_config,content_delivery_type').eq('id', id).single();
  if (result.error) throw result.error;
  return result.data as { name: string; updated_at: string; content_config: ProductContentConfig; content_delivery_type: string };
}
async function updates(id: string) {
  const result = await db.from('audit_log').select('id', { count: 'exact', head: true })
    .eq('table_name', 'products').eq('operation', 'UPDATE').eq('new_values->>id', id);
  if (result.error) throw result.error;
  return result.count;
}
async function mcp(query = '', key?: string): Promise<Client> {
  const client = new Client({ name: 'sellf-course', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${API_URL}/api/mcp${query}`), {
    requestInit: { headers: { authorization: `Bearer ${key ?? await createTestApiKey()}` } },
  }));
  clients.push(client);
  return client;
}
async function call(client: Client, operationId: string, params: Record<string, unknown>) {
  const result = await client.callTool({ name: 'call_operation', arguments: { operationId, params } });
  return { isError: result.isError, ...JSON.parse((result.content as Array<{ text: string }>)[0].text) as Body };
}

/** 9 PL + 9 EN flat materials and the `organize` operation that lays them out in 4 sections, 18 lessons. */
function organize() {
  const { sections } = course() as Required<ProductContentConfig>;
  return { op: 'organize', sections, item_titles: LANGS.map(lang => ({ id: `${lang}1`, title: `Renamed ${lang}1` })) };
}
const addPalette = (sectionId: string) => ({
  op: 'add_lesson', section_id: sectionId, before_id: null,
  lesson: { id: 'palette', title: 'Palette', item_ids: ['v10', 'p10'] },
  items: [
    { id: 'v10', type: 'video_embed', title: 'Colours', is_active: true, config: { embed_url: 'https://youtu.be/AbC123xYz_0' } },
    { id: 'p10', type: 'markdown_text', title: 'Prompt', is_active: true, config: { markdown: 'Three palettes.' } },
  ],
});
const movePalette = { op: 'move_lesson', lang: 'pl', id: 'palette', section_id: 'pl-main', before_id: 'l5' };
const rename = (title: string) => ({ op: 'rename_section', id: 'pl-start', title });

beforeAll(async () => { await createTestApiKey(); });
afterAll(async () => {
  for (const client of clients) await client.close();
  for (const id of scopedKeys) await deleteScopedApiKey(id);
  for (const id of created.reverse()) await db.from('products').delete().eq('id', id);
});

describe('course over REST', () => {
  it('reads the version as the database text, sections and short materials; [] without a course', async () => {
    const id = await product(flat());
    const { status, data, headers } = await read(id);
    expect(status).toBe(200);
    expect(headers.get('cache-control')).toContain('no-store');
    expect(data.data.updated_at).toBe((await row(id)).updated_at);
    expect(data.data.sections).toEqual([]);
    expect(data.data.items).toHaveLength(18);
    expect(data.data.items[3]).toEqual({ id: 'pl4', type: 'markdown_text', title: 'Material pl4', is_active: false, order: 4 });
  });

  it('organizes, adds a lesson and moves it, each with the version the last answer gave', async () => {
    const id = await product(flat());
    const before = (await row(id)).content_config;
    const first = await write(id, (await read(id)).data.data.updated_at, [organize()]);
    expect(first.status).toBe(200);
    expect(first.data.data).toEqual({ updated_at: (await row(id)).updated_at, sections: 4, lessons: 18, items: 18 });
    expect((await row(id)).content_config.content_items.map(item => item.config)).toEqual(before.content_items.map(item => item.config));
    const second = await write(id, first.data.data.updated_at, [addPalette('pl-main')]);
    expect(second.data.data).toMatchObject({ sections: 4, lessons: 19, items: 20 });
    const third = await write(id, second.data.data.updated_at, [movePalette]);
    expect(third.status).toBe(200);
    const saved = (await row(id)).content_config;
    expect(saved.sections!.find(section => section.id === 'pl-main')!.lessons.map(lesson => lesson.id).slice(0, 3)).toEqual(['l4', 'palette', 'l5']);
    expect(saved.content_items.map(item => item.id).slice(3, 7)).toEqual(['pl4', 'v10', 'p10', 'pl5']);
    expect((await read(id)).data.data.updated_at).toBe(third.data.data.updated_at);
    expect(await updates(id)).toBe(3);
  });

  it('writes nothing when one of three operations is wrong and names its field', async () => {
    const id = await product(course());
    const before = await row(id);
    const wrong = { ...addPalette('pl-main'), lesson: { id: 'palette', title: 'Palette', item_ids: ['v10', 'nothing'] } };
    const { status, data } = await write(id, before.updated_at, [rename('Start'), wrong, rename('Never')]);
    expect(status).toBe(400);
    expect(data.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { 'ops.1.lesson.item_ids.1': ['unknown_item'] } });
    expect(await row(id)).toEqual(before);
  });

  it('refuses a missing version, an empty or oversized list and an unknown field', async () => {
    const id = await product(course());
    const version = (await row(id)).updated_at;
    expect((await write(id, undefined, [rename('A')])).data.error!.details).toHaveProperty('expected_updated_at');
    expect((await write(id, 'yesterday', [rename('A')])).status).toBe(400);
    expect((await write(id, version, [])).data.error!.details).toHaveProperty('ops');
    expect((await write(id, version, Array(101).fill(rename('A')))).status).toBe(400);
    expect((await patch<Body>(`/api/v1/products/${id}/course`, { expected_updated_at: version, ops: [rename('A')], name: 'x' })).status).toBe(400);
    expect((await row(id)).updated_at).toBe(version);
  });

  it('answers 409 with the current version, also for a resent operation that already applied', async () => {
    const id = await product(course());
    const version = (await row(id)).updated_at;
    const saved = await write(id, version, [addPalette('pl-main')]);
    expect(saved.status).toBe(200);
    for (const ops of [[rename('Late')], [addPalette('pl-main')]]) {
      const late = await write(id, version, ops);
      expect(late.status).toBe(409);
      expect(late.data.error).toMatchObject({ code: 'CONFLICT', details: { reason: ['stale_product'], updated_at: [saved.data.data.updated_at] } });
    }
  });

  it('lets one of two parallel writes with the same version through, with one audit entry', async () => {
    const id = await product(course());
    const version = (await row(id)).updated_at;
    const results = await Promise.all([write(id, version, [rename('Agent')]),
      patch<Body>(`/api/v1/products/${id}`, { expected_updated_at: version, name: `panel-${id}` })]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    expect(await updates(id)).toBe(1);
  });

  it('answers 400 for a bad id, 404 for no product, 413 for a huge body, 409 for a redirect product', async () => {
    expect((await read('nope')).data.error!.code).toBe('INVALID_INPUT');
    expect((await write('nope', new Date().toISOString(), [rename('A')])).status).toBe(400);
    const missing = crypto.randomUUID();
    expect((await read(missing)).status).toBe(404);
    expect((await write(missing, new Date().toISOString(), [rename('A')])).status).toBe(404);
    const id = await product(course());
    const huge = await write(id, (await row(id)).updated_at, [rename('x'.repeat(1_100_000))]);
    expect(huge.status).toBe(413);
    const redirect = await product(flat(), { content_delivery_type: 'redirect' });
    const refused = await write(redirect, (await row(redirect)).updated_at, [organize()]);
    expect(refused.status).toBe(409);
    expect(refused.data.error!.details).toEqual({ reason: ['not_content_delivery'] });
  });

  it('works on a bundle', async () => {
    const id = await product(flat(), { is_bundle: true });
    const saved = await write(id, (await row(id)).updated_at, [organize()]);
    expect(saved.status).toBe(200);
    const stale = await patch<Body>(`/api/v1/products/${id}`, { expected_updated_at: '2020-01-01T00:00:00+00:00', bundleItemIds: [], name: 'late' });
    expect(stale.status).toBe(409);
    expect(stale.data.error!.details!.reason).toEqual(['stale_product']);
  });

  it('needs products:write and products:read', async () => {
    const id = await product(course());
    for (const [scopes, canRead] of [[['products:read'], true], [['tags:read'], false]] as const) {
      const key = await createScopedApiKey([...scopes]);
      scopedKeys.push(key.id);
      expect((await getWithKey(`/api/v1/products/${id}/course`, key.plaintext)).status).toBe(canRead ? 200 : 403);
      const refused = await fetch(`${API_URL}/api/v1/products/${id}/course`, { method: 'PATCH',
        headers: { 'X-API-Key': key.plaintext, 'Content-Type': 'application/json' }, body: '{}' });
      expect(refused.status).toBe(403);
    }
  });
});

describe('course over MCP', () => {
  it('runs the three calls in compact mode', async () => {
    const id = await product(flat());
    const config = (await row(id)).content_config;
    const client = await mcp('?mode=compact');
    let version = (await call(client, 'get_product_course', { id })).data.updated_at;
    const first = await call(client, 'update_product_course', { id, body: { expected_updated_at: version, ops: [organize()] } });
    expect(first.data).toMatchObject({ sections: 4, lessons: 18, items: 18 });
    expect((await row(id)).content_config.content_items.map(item => item.config)).toEqual(config.content_items.map(item => item.config));
    version = first.data.updated_at;
    const second = await call(client, 'update_product_course', { id, body: { expected_updated_at: version, ops: [addPalette('pl-main')] } });
    expect(second.data).toMatchObject({ lessons: 19, items: 20 });
    const third = await call(client, 'update_product_course', { id, body: { expected_updated_at: second.data.updated_at, ops: [movePalette] } });
    expect(third.isError).toBe(false);
    const late = await call(client, 'update_product_course', { id, body: { expected_updated_at: version, ops: [rename('Late')] } });
    expect(late).toMatchObject({ isError: true, error: { code: 'CONFLICT', details: { reason: ['stale_product'], updated_at: [third.data.updated_at] } } });
    const wrong = await call(client, 'update_product_course', { id, body: { expected_updated_at: third.data.updated_at, ops: [{ op: 'remove_item', id: 'nothing' }] } });
    expect(wrong).toMatchObject({ isError: true, error: { details: { 'ops.0.id': ['unknown_item'] } } });
  });

  it('does not list the write tool for a read-only key', async () => {
    const key = await createScopedApiKey(['products:read']);
    scopedKeys.push(key.id);
    const names = (await (await mcp('', key.plaintext)).listTools()).tools.map(tool => tool.name);
    expect(names).toContain('get_product_course');
    expect(names).not.toContain('update_product_course');
  });
});

describe('product save with a version', () => {
  it('lets an old client rename a course but not replace its content', async () => {
    const id = await product(course());
    const before = await row(id);
    expect((await patch<Body>(`/api/v1/products/${id}`, { name: `renamed-${id}` })).status).toBe(200);
    expect((await row(id)).content_config).toEqual(before.content_config);
    const refused = await patch<Body>(`/api/v1/products/${id}`, { content_config: flat() });
    expect(refused.status).toBe(400);
    expect(refused.data.error!.details).toHaveProperty('expected_updated_at');
    expect((await row(id)).content_config).toEqual(before.content_config);
  });

  it('removes the layout only through flatten', async () => {
    const id = await product(course());
    const refused = await patch<Body>(`/api/v1/products/${id}`, { expected_updated_at: (await row(id)).updated_at, content_config: flat() });
    expect(refused.status).toBe(400);
    expect(refused.data.error!.details).toHaveProperty(['content_config.sections']);
    const flattened = await write(id, (await row(id)).updated_at, [{ op: 'flatten' }]);
    expect(flattened.data.data).toMatchObject({ sections: 0, lessons: 0, items: 18 });
    expect((await read(id)).data.data.sections).toEqual([]);
  });

  it('removes the layout on a save that sends an empty list with the current version', async () => {
    const id = await product(course());
    const version = (await row(id)).updated_at;
    expect((await patch<Body>(`/api/v1/products/${id}`, { expected_updated_at: version, content_config: { ...flat(), sections: [] } })).status).toBe(200);
    const saved = (await row(id)).content_config;
    expect(saved).not.toHaveProperty('sections');
    expect(saved).toEqual(flat());
    const stale = await patch<Body>(`/api/v1/products/${id}`, { expected_updated_at: version, content_config: { ...flat(), sections: [] } });
    expect(stale.status).toBe(409);
  });

  it('turns a course into a redirect on one save with an empty list', async () => {
    const id = await product(course());
    const saved = await patch<Body>(`/api/v1/products/${id}`, {
      expected_updated_at: (await row(id)).updated_at, content_delivery_type: 'redirect', content_config: { redirect_url: 'https://example.com/w527', sections: [] },
    });
    expect(saved.status).toBe(200);
    expect((await row(id)).content_config).toEqual({ redirect_url: 'https://example.com/w527' });
  });

  it('keeps the course when an empty list comes with an old version', async () => {
    const id = await product(course());
    const before = await row(id);
    const stale = await patch<Body>(`/api/v1/products/${id}`, { expected_updated_at: '2020-01-01T00:00:00+00:00', content_config: { ...flat(), sections: [] } });
    expect(stale.status).toBe(409);
    expect((await row(id)).content_config).toEqual(before.content_config);
  });

  it('refuses another delivery type alone when the stored product has sections', async () => {
    const id = await product(course());
    const refused = await patch<Body>(`/api/v1/products/${id}`, { content_delivery_type: 'redirect' });
    expect(refused.status).toBe(400);
    expect(refused.data.error!.details).toHaveProperty('content_delivery_type');
    expect((await row(id)).content_delivery_type).toBe('content');
  });

  it('refuses a course sent to a stored redirect product unless the same save makes it content', async () => {
    const id = await product(flat(), { content_delivery_type: 'redirect' });
    const before = await row(id);
    const body = { expected_updated_at: before.updated_at, content_config: course() };
    const refused = await patch<Body>(`/api/v1/products/${id}`, body);
    expect(refused.status).toBe(400);
    expect(refused.data.error!.details).toHaveProperty('content_delivery_type');
    expect(await row(id)).toEqual(before);
    expect((await patch<Body>(`/api/v1/products/${id}`, { ...body, content_delivery_type: 'content' })).status).toBe(200);
    expect((await row(id)).content_config.sections).toHaveLength(4);
  });

  it('flattens materials in course order on PATCH and on POST', async () => {
    const shuffled = course();
    shuffled.content_items.reverse();
    const order = course().content_items.map(item => item.id);
    const id = await product(course());
    const saved = await patch<Body>(`/api/v1/products/${id}`, { expected_updated_at: (await row(id)).updated_at, content_config: shuffled });
    expect(saved.status).toBe(200);
    expect((await row(id)).content_config.content_items.map(item => item.id)).toEqual(order);
    const slug = `w523-${crypto.randomUUID()}`;
    const posted = await post<Body>('/api/v1/products', { name: slug, slug, description: 'w523', price: 10, currency: 'PLN',
      content_delivery_type: 'content', content_config: shuffled, expected_updated_at: null });
    expect(posted.status).toBe(201);
    created.push(posted.data.data.id);
    expect((await row(posted.data.data.id)).content_config.content_items.map(item => item.order)).toEqual(order.map((_, i) => i + 1));
    expect((await row(posted.data.data.id)).content_config.content_items.map(item => item.id)).toEqual(order);
  });

  it('answers 409 with the current version and writes nothing', async () => {
    const id = await product(flat());
    const version = (await row(id)).updated_at;
    expect((await patch<Body>(`/api/v1/products/${id}`, { name: `moved-${id}` })).status).toBe(200);
    const late = await patch<Body>(`/api/v1/products/${id}`, { expected_updated_at: version, name: `late-${id}`, tags: [] });
    expect(late.status).toBe(409);
    expect(late.data.error!.details).toEqual({ reason: ['stale_product'], updated_at: [(await row(id)).updated_at] });
    expect((await row(id)).name).toBe(`moved-${id}`);
  });
});
