/**
 * The public demo refuses writes in the database too, not only in the panel. Everything runs as the real
 * roles (role and JWT claims as PostgREST sets them) in one transaction that is rolled back.
 * @see scripts/demo-reset-function.sql
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const resetSql = readFileSync(path.resolve(__dirname, '../../../../scripts/demo-reset-function.sql'), 'utf8');
const ADMIN = 'dddddddd-0000-4000-a000-000000000000';
const BUYER = 'aaaaaaaa-1111-4111-a111-111111111111';
const as = (id: string) => `SET LOCAL ROLE authenticated;
  SELECT set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true);`;

/** Runs a statement in a savepoint and records the rows it changed, or the error code. */
const attempt = (name: string, statement: string) => `DO $probe$ DECLARE n bigint; BEGIN
  ${statement}; GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('demo.${name}', n::text, true);
EXCEPTION WHEN OTHERS THEN PERFORM set_config('demo.${name}', SQLSTATE, true); END $probe$;`;

const writes: Record<string, string> = {
  config: `UPDATE public.integrations_config SET gtm_container_id = 'GTM-VISITOR' WHERE id IS NOT NULL`,
  webhook: `INSERT INTO public.webhook_endpoints(url, events, secret) VALUES ('https://visitor.example', '{purchase.completed}', 's')`,
  products: `DELETE FROM public.products WHERE id IS NOT NULL`,
  rules: `UPDATE public.attribution_channel_rules SET channel = 'visitor' WHERE is_default`,
  attribution: `PERFORM public.save_attribution_config(1, '[]'::jsonb)`,
  goal: `PERFORM public.set_revenue_goal(1, now())`,
  refund: `PERFORM public.process_refund_request(gen_random_uuid(), 'approve', 'x')`,
  keyAdd: `INSERT INTO public.api_keys(name, key_prefix, key_hash, admin_user_id)
    VALUES ('visitor', 'sf_live_visi', 'visitor-hash', (SELECT id FROM public.admin_users WHERE user_id = auth.uid()))`,
  keyRemove: `DELETE FROM public.api_keys WHERE name = 'kept'`,
};

/** Tables with an administrator write policy that lack one of the three demo_no_admin_* policies. */
const UNGUARDED = `(SELECT coalesce(string_agg(tablename, ','), '') FROM (SELECT DISTINCT tablename FROM pg_policies p
  WHERE schemaname = 'public' AND cmd <> 'SELECT' AND permissive = 'PERMISSIVE' AND roles && '{authenticated,public}'::name[]
    AND concat(qual, with_check) ~ 'is_admin|admin_users'
    AND (SELECT count(*) FROM pg_policies d WHERE d.schemaname = 'public' AND d.tablename = p.tablename
      AND d.permissive = 'RESTRICTIVE' AND d.policyname LIKE 'demo_no_admin_%') <> 3) t)`;
const names = Object.keys(writes);
/** Every default attribution rule as one JSON text. */
const DEFAULT_RULES = `(SELECT json_agg(json_build_array(priority, channel, field, operator, value, is_active) ORDER BY priority)::text
  FROM public.attribution_channel_rules WHERE is_default)`;
const collect = (keys: string[]) => `json_build_object(${keys.map(k => `'${k}', current_setting('demo.${k}', true)`).join(',')})`;

function runSql<T>(sql: string): T {
  const output = execFileSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=postgres', getTestDatabaseContainer(),
    'psql', '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  return JSON.parse(output.trim().split('\n').at(-1)!) as T;
}

describe('the demo database after a reset', () => {
  let result: { admin: Record<string, string>; reads: Record<string, number>; buyer: string; rules: unknown; unguarded: string };

  beforeAll(() => {
    result = runSql(`LOAD 'safeupdate';
      SET ROLE postgres;
      BEGIN;
      SET LOCAL lock_timeout = '20s';
      ${resetSql}
      SELECT set_config('demo.installed', ${DEFAULT_RULES}, true);
      SELECT public.demo_reset_data();
      -- A visitor's traces from before the database refused them.
      DELETE FROM public.attribution_channel_rules WHERE priority = 100;
      UPDATE public.attribution_channel_rules SET channel = 'visitor' WHERE priority = 200;
      INSERT INTO public.attribution_channel_rules(priority, channel, field, operator, value, is_default)
        VALUES (1, 'visitor', 'source', 'equals', 'visitor', true);
      SELECT public.demo_reset_data();
      INSERT INTO public.api_keys(name, key_prefix, key_hash, admin_user_id)
        VALUES ('kept', 'sf_live_kept', 'h', (SELECT id FROM public.admin_users WHERE user_id = '${ADMIN}'));
      ${as(ADMIN)}
      ${names.map(name => attempt(name, writes[name])).join('\n')}
      SELECT set_config('demo.read_products', (SELECT count(*) FROM public.products)::text, true);
      SELECT set_config('demo.read_orders', (SELECT count(*) FROM public.payment_transactions)::text, true);
      SELECT set_config('demo.read_config', (SELECT count(*) FROM public.integrations_config)::text, true);
      SELECT set_config('demo.read_stats', (public.get_dashboard_stats() IS NOT NULL)::int::text, true);
      RESET ROLE; SET ROLE postgres;
      ${as(BUYER)}
      ${attempt('buyer', `PERFORM public.grant_free_product_access('starter-guide')`)}
      RESET ROLE; SET ROLE postgres;
      SELECT json_build_object(
        'admin', ${collect(names)},
        'reads', ${collect(['read_products', 'read_orders', 'read_config', 'read_stats'])},
        'buyer', current_setting('demo.buyer', true),
        'unguarded', ${UNGUARDED},
        'rules', (SELECT json_build_object('total', count(*), 'defaults', count(*) FILTER (WHERE is_default),
          'visitor', count(*) FILTER (WHERE channel = 'visitor'),
          'asInstalled', ${DEFAULT_RULES} = current_setting('demo.installed')) FROM public.attribution_channel_rules));
      ROLLBACK;`);
  });

  it('refuses every write of the demo administrator, directly and through administrator functions', () => {
    expect(result.admin).toEqual({
      config: '0', webhook: '42501', products: '0', rules: '0', attribution: '42501', goal: '42501', refund: '42501',
      keyAdd: '42501', keyRemove: '0',
    });
  });

  it('leaves no table with an administrator write policy unguarded', () => {
    expect(result.unguarded).toBe('');
  });

  it('lets the demo administrator read the panel and a customer claim a free product', () => {
    expect(Number(result.reads.read_products)).toBe(18);
    expect(Number(result.reads.read_orders)).toBe(83);
    expect(result.reads).toMatchObject({ read_config: '1', read_stats: '1' });
    expect(result.buyer).toBe('1');
  });

  it('brings the default attribution rules back as installed', () => {
    expect(result.rules).toEqual({ total: 11, defaults: 11, visitor: 0, asInstalled: true });
  });
});

describe('a shop that is not the demo', () => {
  it('has no demo restriction and its administrator saves settings', () => {
    const result = runSql<{ policies: number; saved: string }>(`SET ROLE postgres; BEGIN;
      INSERT INTO auth.users (instance_id, id, aud, role, email)
        VALUES ('00000000-0000-0000-0000-000000000000', '11111111-2222-4333-a444-555555555555', 'authenticated', 'authenticated', 'owner@demo-ro-shop.test');
      INSERT INTO public.admin_users(user_id) VALUES ('11111111-2222-4333-a444-555555555555');
      ${as('11111111-2222-4333-a444-555555555555')}
      ${attempt('config', writes.config)}
      RESET ROLE; SET ROLE postgres;
      SELECT json_build_object('saved', current_setting('demo.config', true),
        'policies', (SELECT count(*) FROM pg_policies WHERE permissive = 'RESTRICTIVE' AND policyname LIKE 'demo%'));
      ROLLBACK;`);
    expect(result).toEqual({ saved: '1', policies: 0 });
  });
});
