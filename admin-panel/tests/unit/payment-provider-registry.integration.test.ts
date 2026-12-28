/**
 * Payment provider registry and order provenance (release 2026.12.2, W412):
 * - the rows Stripe and bank-transfer orders could hold before keep exactly the same acceptance;
 * - a new provider is one registry row, with no change to any table rule;
 * - an imported order keeps its source system, source number and original gateway, once per source number;
 * - buyers and visitors cannot read or write the registry or the import tables; admins read them.
 * Every case runs inside a transaction that is rolled back.
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql
 * @see src/lib/payments/providers.ts
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { PAYMENT_PROVIDERS } from '@/lib/payments/providers';
import { getTestDatabaseContainer } from '../helpers/database-container';

const ids = {
  product: 'e4120000-0000-4000-a000-000000000001',
  buyer: 'e4120000-0000-4000-a000-000000000002',
  admin: 'e4120000-0000-4000-a000-000000000003',
  batch: 'e4120000-0000-4000-a000-000000000004',
  order: 'e4120000-0000-4000-a000-000000000005',
};
const source = 'w412-woo';

function run(body: string): string {
  const sql = `BEGIN;
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${ids.buyer}','w412-buyer@example.com',now()),
      ('${ids.admin}','w412-admin@example.com',now());
    INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}') ON CONFLICT DO NOTHING;
    INSERT INTO public.products(id,name,slug,price,currency) VALUES('${ids.product}','Registry','w412-registry',199,'PLN');
    ${body}
    ROLLBACK;`;
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
/** Runs `statement` and requires it to fail with `sqlstate`. */
const rejects = (statement: string, sqlstate: string, message: string) => `DO $test$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN OTHERS THEN
      IF SQLSTATE <> '${sqlstate}' THEN RAISE EXCEPTION '${message}: got % %', SQLSTATE, SQLERRM; END IF; RETURN; END;
    RAISE EXCEPTION '${message}: statement was accepted';
  END $test$;`;

const order = (provider: string, extra = '', values = '') =>
  `INSERT INTO public.payment_transactions(product_id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version${extra})
     VALUES('${ids.product}','w412-buyer@example.com',19900,'PLN','pending','${provider}',1${values})`;
const batch = `INSERT INTO public.import_batches(id,source_system,label,created_by) VALUES('${ids.batch}','${source}','Woo export','${ids.admin}')`;
const importedOrder = (ref: string, id = 'gen_random_uuid()') =>
  `INSERT INTO public.payment_transactions(id,product_id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version,
     paid_at,source_system,source_ref,source_gateway,import_batch_id)
   VALUES(${id},'${ids.product}','w412-buyer@example.com',19900,'PLN','completed','import',1,
     '2026-03-12T10:16:40Z','${source}','${ref}','Tpay','${ids.batch}')`;

describe('payment provider registry', () => {
  it('accepts exactly the Stripe and bank-transfer rows the previous rules accepted', () => {
    // Every combination of the columns the provider rules read, judged by the 2026.12.1 rules verbatim.
    // An order is never settled by the import provider (nothing moved money in Sellf).
    const out = run(`DO $test$
      DECLARE p text; s text; v int; pi text; sv text; i int := 0; ok boolean; was boolean; constraint_name text;
      BEGIN
        FOREACH p IN ARRAY ARRAY['stripe','bank_transfer'] LOOP
        FOR s IN SELECT unnest(ARRAY[NULL,'cs_ok','bad-session']) LOOP
        FOR v IN SELECT unnest(ARRAY[NULL,1]) LOOP
        FOR pi IN SELECT unnest(ARRAY[NULL,'pi_ok']) LOOP
        FOR sv IN SELECT unnest(ARRAY[NULL,'stripe','bank_transfer','import']) LOOP
          i := i + 1;
          was := ((p = 'stripe' AND s IS NOT NULL AND length(s) BETWEEN 1 AND 255 AND s ~* '^(cs_|pi_|in_)[a-zA-Z0-9_]+$')
            OR (p = 'bank_transfer' AND s IS NULL AND v IS NOT NULL
              AND (pi IS NULL OR (sv IS NOT DISTINCT FROM 'stripe' AND pi ~ '^pi_[A-Za-z0-9_]+$')))) IS DISTINCT FROM false
            AND (sv IS NULL OR sv IN ('bank_transfer','stripe'));
          BEGIN
            INSERT INTO public.payment_transactions(product_id,customer_email,amount,currency,status,payment_provider,
                pricing_snapshot_version,session_id,stripe_payment_intent_id,settled_via)
              VALUES('${ids.product}','w412-buyer@example.com',100,'PLN','pending',p,v,
                CASE WHEN s IS NULL THEN NULL ELSE s || '_' || i END, CASE WHEN pi IS NULL THEN NULL ELSE pi || '_' || i END, sv);
            ok := true;
          EXCEPTION WHEN check_violation THEN
            GET STACKED DIAGNOSTICS constraint_name = CONSTRAINT_NAME;
            IF constraint_name NOT IN ('payment_transactions_provider_ref_chk','payment_transactions_settled_via_check') THEN
              RAISE EXCEPTION 'case %: unexpected rule %', i, constraint_name;
            END IF;
            ok := false;
          END;
          IF ok IS DISTINCT FROM was THEN
            RAISE EXCEPTION 'case % (%,%,%,%,%): accepted=% but the previous rule says %', i, p, s, v, pi, sv, ok, was;
          END IF;
        END LOOP; END LOOP; END LOOP; END LOOP; END LOOP;
        PERFORM set_config('w412.cases', i::text, true);
      END $test$;
      SELECT 'cases=' || current_setting('w412.cases');`);
    expect(out).toContain('cases=96');
  });

  it('refuses an unknown provider until it has a registry row, with no change to any table rule', () => {
    expect(() => run(`
      ${rejects(order('w412pay'), '23503', 'An unregistered provider must be refused')}
      CREATE TEMP TABLE rules_before AS SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid='public.payment_transactions'::regclass;
      INSERT INTO public.payment_providers(id,kind) VALUES('w412pay','gateway');
      ${order('w412pay')};
      ${assert(`NOT EXISTS (SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.payment_transactions'::regclass
        EXCEPT SELECT conname, def FROM rules_before)`, 'Adding a provider must not change any table rule')}
      ${rejects(order('w412pay', ',session_id', ",'cs_w412pay'"), '23514', 'Stripe columns belong to Stripe only')}
      ${rejects("INSERT INTO public.payment_providers(id,kind) VALUES('Bad Id','gateway')", '23514', 'Provider ids are lower-case slugs')}
      ${rejects("INSERT INTO public.payment_providers(id,kind) VALUES('w412other','cash')", '23514', 'Provider kind is a known behaviour class')}`)).not.toThrow();
  });

  it('settles orders only through a registered provider', () => {
    expect(() => run(rejects(order('bank_transfer', ',settled_via', ",'w412pay'"), '23503', 'settled_via must name a registered provider')))
      .not.toThrow();
  });

  it('keeps the TypeScript provider list equal to the registry rows', () => {
    const rows = run(`SELECT json_object_agg(id, kind ORDER BY id) FROM public.payment_providers;`).split('\n').find(line => line.startsWith('{'))!;
    const fromDb = JSON.parse(rows) as Record<string, string>;
    const fromTs = Object.fromEntries(Object.entries(PAYMENT_PROVIDERS).map(([id, provider]) => [id, provider.kind]));
    expect(fromDb).toEqual(fromTs);
    expect(Object.keys(fromDb).sort()).toEqual(['bank_transfer', 'free', 'import', 'stripe']);
  });
});

describe('imported order provenance', () => {
  it('saves an imported order with its source and refuses a second order with the same source number', () => {
    expect(() => run(`${batch};
      ${importedOrder('4512', `'${ids.order}'`)};
      ${assert(`EXISTS (SELECT 1 FROM public.payment_transactions WHERE id='${ids.order}' AND source_system='${source}'
        AND source_ref='4512' AND source_gateway='Tpay' AND import_batch_id='${ids.batch}' AND settled_via IS NULL)`, 'The import is saved')}
      ${rejects(importedOrder('4512'), '23505', 'One order per source number')}
      ${importedOrder('4513')};`)).not.toThrow();
  });

  it('ties the import provider to an import batch and requires the source number', () => {
    expect(() => run(`${batch};
      ${rejects(order('import'), '23514', 'An import order needs its batch')}
      ${rejects(order('bank_transfer', ',import_batch_id,source_system,source_ref', `,'${ids.batch}','${source}','1'`), '23514',
        'Only import orders belong to a batch')}
      ${rejects(order('import', ',import_batch_id,source_system', `,'${ids.batch}','${source}'`), '23514', 'An import order needs its source number')}
      ${rejects(order('import', ',import_batch_id,source_system,source_ref', `,'${ids.batch}','Woo Commerce','1'`), '23514',
        'Source system is a slug')}
      ${rejects(order('bank_transfer', ',source_ref', `,'4512'`), '23514', 'A source number needs its source system')}
      ${rejects(order('bank_transfer', ',source_system', `,'${source}'`), '23514', 'A source system needs its source number')}`)).not.toThrow();
  });

  it('records import items once per source key and accepts import as an access source', () => {
    expect(() => run(`${batch};
      INSERT INTO public.import_items(batch_id,source_system,kind,source_ref,outcome,target_id)
        VALUES('${ids.batch}','${source}','customer','c-117','created','${ids.buyer}');
      INSERT INTO public.import_items(batch_id,source_system,kind,source_ref,outcome)
        VALUES('${ids.batch}','${source}','customer','c-117','unchanged');
      ${rejects(`INSERT INTO public.import_items(batch_id,source_system,kind,source_ref,outcome)
        VALUES('${ids.batch}','${source}','customer','c-117','created')`, '23505', 'One created item per source key')}
      ${rejects(`INSERT INTO public.import_items(batch_id,source_system,kind,source_ref,outcome)
        VALUES('${ids.batch}','${source}','refund','r-1','created')`, '23514', 'Item kind is known')}
      INSERT INTO public.user_product_access(user_id,product_id,grant_source,access_granted_at)
        VALUES('${ids.buyer}','${ids.product}','import','2026-03-12T10:16:40Z');
      ${assert(`EXISTS (SELECT 1 FROM public.user_product_access WHERE user_id='${ids.buyer}' AND product_id='${ids.product}'
        AND grant_source='import' AND access_granted_at='2026-03-12T10:16:40Z'::timestamptz)`, 'Imported access keeps its source and date')}`)).not.toThrow();
  });
});

describe('registry and import tables access', () => {
  const tables = ['payment_providers', 'import_batches', 'import_items'];
  const as = (claims: string, role: string, body: string) =>
    `SELECT set_config('request.jwt.claims','${claims}',true); SET LOCAL ROLE ${role}; ${body} RESET ROLE;`;
  const seed = `${batch}; INSERT INTO public.import_items(batch_id,source_system,kind,source_ref,outcome)
    VALUES('${ids.batch}','${source}','order','4512','created');`;

  it('denies visitors any read or write', () => {
    expect(() => run(`${seed} ${as('{"role":"anon"}', 'anon', tables.map(table => `
      ${rejects(`PERFORM 1 FROM public.${table}`, '42501', `anon must not read ${table}`)}
      ${rejects(`DELETE FROM public.${table}`, '42501', `anon must not write ${table}`)}`).join(''))}`)).not.toThrow();
  });

  it('shows signed-in buyers no rows and lets them write nothing', () => {
    expect(() => run(`${seed} ${as(`{"role":"authenticated","sub":"${ids.buyer}"}`, 'authenticated', `
      ${tables.map(table => assert(`(SELECT count(*) FROM public.${table})=0`, `buyer must not see ${table}`)).join('\n')}
      ${rejects("INSERT INTO public.payment_providers(id,kind) VALUES('w412buyer','gateway')", '42501', 'buyer must not add providers')}
      ${rejects(`UPDATE public.import_batches SET status='completed'`, '42501', 'buyer must not change batches')}
      ${rejects(`DELETE FROM public.import_items`, '42501', 'buyer must not delete items')}`)}`)).not.toThrow();
  });

  it('lets admins read the registry and import tables', () => {
    expect(() => run(`${seed} ${as(`{"role":"authenticated","sub":"${ids.admin}"}`, 'authenticated', `
      ${assert('(SELECT count(*) FROM public.payment_providers)>=3', 'admin reads providers')}
      ${assert(`(SELECT count(*) FROM public.import_batches WHERE id='${ids.batch}')=1`, 'admin reads batches')}
      ${assert(`(SELECT count(*) FROM public.import_items WHERE batch_id='${ids.batch}')=1`, 'admin reads items')}
      ${rejects(`UPDATE public.import_batches SET status='completed'`, '42501', 'admin writes only through the service')}`)}`)).not.toThrow();
  });
});
