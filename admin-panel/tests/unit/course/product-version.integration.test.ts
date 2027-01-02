/** Product version check through the real private RPCs. */
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { course, flat } from './fixture';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const actor = 'dddddddd-0000-4000-a000-000000000000';
const event_actor = { type: 'user', id: actor };
const created: string[] = [];

const save = (id: string, product_data: Record<string, unknown>) =>
  db.rpc('mutate_product_as', { event_actor, operation_param: 'UPDATE', product_data, product_id: id, actor_id: actor });

async function product(content_config: object, extra: Record<string, unknown> = {}) {
  const slug = `w522-${crypto.randomUUID()}`;
  const result = await db.rpc('mutate_product_as', { event_actor, operation_param: 'INSERT', product_id: null, actor_id: actor,
    product_data: { name: slug, slug, price: 10, currency: 'PLN', content_delivery_type: 'content', content_config, ...extra } });
  expect(result.error).toBeNull();
  created.push(result.data![0].id);
  return result.data![0].id as string;
}
async function row(id: string) {
  const result = await db.from('products').select('name,updated_at,content_config').eq('id', id).single();
  expect(result.error).toBeNull();
  return result.data!;
}
async function updates(id: string) {
  const result = await db.from('audit_log').select('id', { count: 'exact', head: true })
    .eq('table_name', 'products').eq('operation', 'UPDATE').eq('new_values->>id', id);
  expect(result.error).toBeNull();
  return result.count;
}

afterAll(async () => {
  for (const id of created.reverse()) await db.from('products').delete().eq('id', id);
});

describe('product version', () => {
  it('grows on every write, also twice within one transaction', async () => {
    const id = await product(flat());
    const touch = `UPDATE public.products SET description='x' WHERE id='${id}' RETURNING updated_at;`;
    const times = execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-qtA', '-v', 'ON_ERROR_STOP=1'],
      { input: `BEGIN; ${touch} ${touch} COMMIT;`, encoding: 'utf8' }).trim().split('\n');
    expect(times).toHaveLength(2);
    expect(times[1] > times[0]).toBe(true);
  });

  it('keeps the version when only sale counters and Stripe references change', async () => {
    const id = await product(flat(), { sale_price: 5 });
    const version = (await row(id)).updated_at;
    expect((await db.rpc('increment_sale_quantity_sold', { p_product_id: id, p_quantity: 2 })).data).toBe(true);
    expect((await db.from('products').update({ stripe_price_id: `price_${id}` }).eq('id', id)).error).toBeNull();
    expect((await db.from('products').update({ stripe_product_id: `prod_${id}` }).eq('id', id)).error).toBeNull();
    expect((await row(id)).updated_at).toBe(version);
    expect((await save(id, { name: `after-sale-${id}`, expected_updated_at: version })).error).toBeNull();
    expect((await db.from('products').select('sale_quantity_sold').eq('id', id).single()).data?.sale_quantity_sold).toBe(2);
  });

  it('grows when a seller field changes with a counter, and on a sessions-only save', async () => {
    const id = await product(flat(), { sale_price: 5 });
    const first = (await row(id)).updated_at;
    expect((await db.from('products').update({ price: 12, sale_quantity_sold: 1 }).eq('id', id)).error).toBeNull();
    const second = (await row(id)).updated_at;
    expect(second > first).toBe(true);
    expect((await save(id, { sessions: [] })).error).toBeNull();
    expect((await row(id)).updated_at > second).toBe(true);
  });

  it('lets one of two parallel saves with the same version through, with one audit entry', async () => {
    const id = await product(course());
    const version = (await row(id)).updated_at;
    const results = await Promise.all(['first', 'second'].map(name => save(id, { name: `${name}-${id}`, expected_updated_at: version })));
    const failed = results.filter(result => result.error);
    expect(failed).toHaveLength(1);
    expect(failed[0].error!.details).toBe('stale_product');
    expect(await updates(id)).toBe(1);
    expect((await row(id)).updated_at > version).toBe(true);
  });

  it('refuses a content change of a course without a version and keeps the data', async () => {
    const id = await product(course());
    const before = await row(id);
    const result = await save(id, { name: `old-client-${id}`, content_config: flat() });
    expect(result.error?.details).toBe('version_required');
    expect(await row(id)).toEqual(before);
    expect(await updates(id)).toBe(0);
  });

  it('keeps other saves of a course working without a version', async () => {
    const id = await product(course());
    expect((await save(id, { name: `renamed-${id}` })).error).toBeNull();
    expect((await save(id, { content_config: course(), price: 11 })).error).toBeNull();
    expect((await save(id, { content_config: flat(), expected_updated_at: (await row(id)).updated_at })).error).toBeNull();
    expect((await row(id)).content_config).not.toHaveProperty('sections');
  });

  it('saves a product without sections as before', async () => {
    const id = await product(flat());
    expect((await save(id, { content_config: { content_items: [] } })).error).toBeNull();
    expect((await save(id, { content_config: course(), expected_updated_at: null })).error).toBeNull();
  });

  it('checks the version of a bundle before writing fields or components', async () => {
    const component = await product(flat());
    const bundle = await product(flat(), { is_bundle: true, is_active: false });
    const components = () => db.from('bundle_items').select('component_product_id').eq('bundle_product_id', bundle);
    const together = (version: string) => db.rpc('mutate_bundle_product_as', { event_actor, actor_id: actor, p_product_id: bundle,
      product_data: { name: `saved-${bundle}`, expected_updated_at: version }, p_component_ids: [component] });
    const version = (await row(bundle)).updated_at;
    expect((await save(bundle, { description: 'moved on' })).error).toBeNull();
    expect((await together(version)).error?.details).toBe('stale_product');
    expect((await components()).data).toEqual([]);
    expect((await together((await row(bundle)).updated_at)).error).toBeNull();
    expect((await components()).data).toEqual([{ component_product_id: component }]);
  });
});
