/** Template and offer history keeps the latest 50 drafts and every published version (X-0684461231, F-ec8f7c081b). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@/lib/storefront-templates/fixtures';
import { account, db, product, sql, type Account } from './db';

const offer = { format: 1, enabled: true, templateId: 'offer-default', settings: { density: 'comfortable' }, content: {}, tokens: null };
let admin: Account, saved = '', first = 0;
beforeAll(async () => {
  admin = await account({ admin: true });
  saved = sql(`SELECT json_build_object('draft',draft,'published',published) FROM public.storefront_config;`);
  first = Number(sql('SELECT revision FROM public.storefront_config;'));
});
afterAll(() => {
  const literal = saved.replaceAll("'", "''");
  sql(`BEGIN;
    UPDATE public.storefront_config c SET revision=${first}, draft=nullif(s.v->'draft','null'), published=s.v->'published' FROM (SELECT '${literal}'::jsonb v) s;
    DELETE FROM public.storefront_config_history WHERE revision>${first};
    DELETE FROM public.audit_log WHERE table_name='storefront_config' AND (new_values->>'revision')::bigint>${first};
    COMMIT;`);
});

/** One lifecycle per table: `save` runs the RPC at the current revision and returns the new one. */
async function lifecycle(rpc: (operation: string, config: unknown, restored: number | null, revision: number) => Promise<any>, start: number) {
  let revision = start;
  const save = async (operation: string, config: unknown = null, restored: number | null = null) => {
    const { data, error } = await rpc(operation, config, restored, revision);
    expect({ error, data }).toMatchObject({ error: null, data: { success: true } });
    return revision = data.revision;
  };
  return save;
}

async function proves(save: Awaited<ReturnType<typeof lifecycle>>, config: unknown, rows: () => number[][] ) {
  const source = await save('draft', config);
  const published = await save('publish');
  const reset = await save('reset', config);
  await save('publish');
  const restored = await save('rollback', null, published);
  const early = await save('draft', config);
  for (let n = 0; n < 59; n++) await save(n % 10 ? 'draft' : 'reset', config);
  const kept = new Map(rows().map(([revision, isDraft]) => [revision, isDraft]));
  expect([...kept.values()].filter(Boolean)).toHaveLength(50);
  expect([published, restored].every(r => kept.has(r))).toBe(true);
  expect([source, reset, early].some(r => kept.has(r))).toBe(false);
  await save('rollback', null, published);
}

const parse = (out: string) => out.split('\n').filter(Boolean).map(line => line.split('|').map(Number));

describe('history has an end', () => {
  it('the storefront keeps 50 drafts and resets, and published versions stay restorable', async () => {
    const start = Number(sql('SELECT revision FROM public.storefront_config;'));
    const save = await lifecycle(async (operation, config, restored, revision) => db.rpc('mutate_storefront_config', { expected_revision: revision, operation,
      validated_config: config as never, restored_from: restored as never, actor_user_id: admin.id, actor_method: 'session' }), start);
    await proves(save, DEFAULT_CONFIG, () => parse(sql(`SELECT revision, (operation IN ('draft','reset'))::int FROM public.storefront_config_history ORDER BY revision;`)));
  }, 90000);

  it('a product offer keeps 50 drafts and resets of its own, and published versions stay restorable', async () => {
    const item = await product(), other = await product();
    const rows = (id: string) => () => parse(sql(`SELECT revision, (operation IN ('draft','reset'))::int FROM public.product_offer_history WHERE product_id='${id}' ORDER BY revision;`));
    const on = (id: string) => lifecycle(async (operation, config, restored, revision) => db.rpc('mutate_product_offer', { offer_product_id: id, expected_revision: revision,
      operation, validated_config: config as never, restored_from: restored as never, actor_user_id: admin.id, actor_method: 'session' }), 0);
    await (await on(other.id))('draft', offer);
    await proves(await on(item.id), offer, rows(item.id));
    expect(rows(other.id)()).toHaveLength(2);
  }, 90000);
});
