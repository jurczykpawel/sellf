/**
 * The demo reset function on the real schema (W469). demo_reset_data() empties the public schema and seeds it
 * again, so every table a migration fills must be either kept by the function or restored by it; a new one that
 * is neither fails here, before the hourly reset on the demo does.
 *
 * Everything runs in one transaction that is rolled back (TRUNCATE is transactional), so the local database
 * keeps its data. The function is applied by hand to the demo: see docs/agents/release.md.
 * @see scripts/demo-reset-function.sql
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const root = path.resolve(__dirname, '../../../..');
const resetSql = readFileSync(path.join(root, 'scripts/demo-reset-function.sql'), 'utf8');

/** Public tables a migration writes rows into when it runs (function bodies only write at call time). */
function migrationFilledTables(): string[] {
  const dir = path.join(root, 'supabase/migrations');
  const tables = new Set<string>();
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql'))) {
    const sql = readFileSync(path.join(dir, file), 'utf8')
      .replace(/--.*$/gm, '')
      .replace(/\bAS\s+(\$\w*\$)[\s\S]*?\1/gi, '');
    for (const match of sql.matchAll(/\bINSERT\s+INTO\s+(?:public\.)?([a-z_]+)(?![a-z_.])/gi)) tables.add(match[1]);
  }
  return [...tables].sort();
}

const filled = migrationFilledTables();

/** Runs SQL as the superuser of the local database and returns the JSON of its last line. */
function runSql<T>(sql: string): T {
  const output = execFileSync(
    'docker',
    ['exec', '-i', '-e', 'PGPASSWORD=postgres', getTestDatabaseContainer(), 'psql', '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
  );
  return JSON.parse(output.trim().split('\n').at(-1)!) as T;
}

/** What a visitor of the public demo can leave behind in the settings. */
const visitorChanges = `
  UPDATE public.maintenance_mode SET enabled = true WHERE ctid IS NOT NULL;
  UPDATE public.integrations_config SET gtm_container_id = 'GTM-VISITOR' WHERE ctid IS NOT NULL;
  UPDATE public.bank_transfer_config SET bank_account_holder = 'Visitor' WHERE ctid IS NOT NULL;
  UPDATE public.invoicing_config SET exemption = 'Visitor' WHERE ctid IS NOT NULL;
  UPDATE public.attribution_settings SET click_id_retention_days = 1 WHERE ctid IS NOT NULL;
  UPDATE public.storefront_config SET draft = published WHERE ctid IS NOT NULL;
  UPDATE public.attribution_channel_rules SET is_active = false WHERE ctid IS NOT NULL;
  UPDATE public.sales_currencies SET enabled = false, margin_bps = 50 WHERE currency = 'EUR';
  DELETE FROM public.sales_currency_countries WHERE country = 'AT';
  UPDATE public.shop_config SET foreign_sales_mode = 'convert' WHERE ctid IS NOT NULL;
  INSERT INTO public.attribution_channel_rules(priority, channel, field, operator, value)
    VALUES (1, 'visitor', 'source', 'equals', 'visitor');`;

const state = `SELECT json_build_object(
  'rows', (SELECT json_object_agg(name, (xpath('/row/c/text()',
      query_to_xml(format('SELECT count(*) c FROM public.%I', name), false, true, '')))[1]::text::int)
    FROM unnest(ARRAY[${filled.map(name => `'${name}'`).join(',')}]) AS name WHERE to_regclass('public.' || name) IS NOT NULL),
  'admins', (SELECT json_agg(u.email) FROM public.admin_users a JOIN auth.users u ON u.id = a.user_id),
  'products', (SELECT count(*) FROM public.products),
  'bundleItems', (SELECT count(*) FROM public.bundle_items),
  'coupons', (SELECT count(*) FROM public.coupons),
  'transactions', (SELECT count(*) FROM public.payment_transactions),
  'providers', (SELECT json_agg(id ORDER BY id) FROM public.payment_providers),
  'maintenance', (SELECT enabled FROM public.maintenance_mode),
  'gtm', (SELECT gtm_container_id FROM public.integrations_config),
  'bankHolder', (SELECT bank_account_holder FROM public.bank_transfer_config),
  'exemption', (SELECT exemption FROM public.invoicing_config),
  'retention', (SELECT click_id_retention_days FROM public.attribution_settings),
  'storefrontDraft', (SELECT draft FROM public.storefront_config),
  'customRules', (SELECT count(*) FROM public.attribution_channel_rules WHERE NOT is_default),
  'inactiveRules', (SELECT count(*) FROM public.attribution_channel_rules WHERE NOT is_active),
  'eur', (SELECT json_build_object('enabled', enabled, 'margin', margin_bps) FROM public.sales_currencies WHERE currency = 'EUR'),
  'austria', (SELECT currency FROM public.sales_currency_countries WHERE country = 'AT'),
  'foreignSales', (SELECT foreign_sales_mode FROM public.shop_config)
);`;

describe('demo_reset_data() on the migrated schema', () => {
  let after: Record<string, unknown> & { rows: Record<string, number> };

  beforeAll(() => {
    // PostgREST loads safeupdate for the cron's REST call (no UPDATE or DELETE without WHERE). Loading it needs
    // a superuser; the script then runs as postgres, which owns the function on the demo.
    const sql = `LOAD 'safeupdate';
      SET ROLE postgres;
      BEGIN;
      SET LOCAL lock_timeout = '20s';
      ${resetSql}
      ${visitorChanges}
      SELECT public.demo_reset_data();
      SELECT public.demo_reset_data();
      ${state}
      ROLLBACK;`;
    after = runSql(sql);
  });

  it('seeds the demo admin, products, the bundle, coupons and transactions, twice in a row', () => {
    expect(after).toMatchObject({
      admins: ['demo@sellf.app'], products: 18, bundleItems: 2, coupons: 4, transactions: 83,
    });
  });

  it('leaves no table that migrations fill empty', () => {
    expect(filled).toContain('payment_providers');
    expect(Object.entries(after.rows).filter(([, count]) => count === 0).map(([name]) => name)).toEqual([]);
    expect(after.providers).toEqual(['bank_transfer', 'free', 'import', 'stripe']);
  });

  it('puts the settings a visitor changed back to the defaults', () => {
    expect(after).toMatchObject({
      maintenance: false, gtm: null, bankHolder: '', exemption: '', retention: 30,
      storefrontDraft: null, customRules: 0, inactiveRules: 0,
    });
  });

  it('puts the sales currencies and countries back to the starting data', () => {
    expect(after).toMatchObject({ eur: { enabled: true, margin: null }, austria: 'EUR', foreignSales: 'off' });
  });
});

describe('demo_reset_data() on a database that is not the demo', () => {
  it('refuses and leaves every row where it was', () => {
    // A shop with its own users and no demo admin: what a wrong project ref would point the SQL at.
    const result = runSql<Record<string, unknown>>(`LOAD 'safeupdate';
      SET ROLE postgres;
      BEGIN;
      SET LOCAL lock_timeout = '20s';
      ${resetSql}
      TRUNCATE auth.users CASCADE;
      INSERT INTO auth.users (instance_id, id, aud, role, email)
        VALUES ('00000000-0000-0000-0000-000000000000', '11111111-2222-4333-a444-555555555555',
          'authenticated', 'authenticated', 'owner@w470-other-shop.test');
      INSERT INTO public.products (name, slug, description, price, currency)
        VALUES ('Other shop product', 'w470-other-shop', 'x', 10, 'USD');
      DO $$ BEGIN
        PERFORM public.demo_reset_data();
      EXCEPTION WHEN raise_exception THEN
        PERFORM set_config('w470.refusal', SQLERRM, true);
      END $$;
      SELECT json_build_object(
        'refusal', current_setting('w470.refusal', true),
        'users', (SELECT json_agg(email) FROM auth.users),
        'kept', (SELECT count(*) FROM public.products WHERE slug = 'w470-other-shop'),
        'config', (SELECT proconfig FROM pg_proc WHERE oid = 'public.demo_reset_data()'::regprocedure)
      );
      ROLLBACK;`);
    expect(result).toEqual({
      refusal: expect.stringContaining('not a demo database'),
      users: ['owner@w470-other-shop.test'],
      kept: 1,
      config: ['search_path=""'],
    });
  });
});
