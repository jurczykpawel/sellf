/**
 * An administrator's grant of a bundle (mutate_access: panel "Grant access", POST /api/v1/users/{id}/access)
 * gives the buyer the bundle's components the same way a purchase does: each component with its own
 * period, an audit entry and an access.granted event, in the same transaction.
 * @see supabase/migrations/20261220120000_release_2026_12_4.sql
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

function fixture() {
  const key = randomUUID().slice(0, 8);
  return {
    key, buyer: randomUUID(), admin: randomUUID(), bundle: randomUUID(),
    timed: randomUUID(), forever: randomUUID(), owned: randomUUID(),
  };
}

function run(body: string): string {
  const ids = fixture();
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
      ('${ids.buyer}','w464-buyer-${ids.key}@example.com',now()),('${ids.admin}','w464-admin-${ids.key}@example.com',now());
    INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}') ON CONFLICT DO NOTHING;
    INSERT INTO public.products(id,name,slug,price,currency,is_bundle,auto_grant_duration_days) VALUES
      ('${ids.bundle}','Bundle','w464-bundle-${ids.key}',40,'PLN',true,NULL),
      ('${ids.timed}','Timed','w464-timed-${ids.key}',10,'PLN',false,30),
      ('${ids.forever}','Forever','w464-forever-${ids.key}',10,'PLN',false,NULL),
      ('${ids.owned}','Owned','w464-owned-${ids.key}',10,'PLN',false,30);
    INSERT INTO public.bundle_items(bundle_product_id,component_product_id,display_order) VALUES
      ('${ids.bundle}','${ids.timed}',0),('${ids.bundle}','${ids.forever}',1),('${ids.bundle}','${ids.owned}',2);
    DO $f$ BEGIN PERFORM public.grant_product_access_service_role('${ids.buyer}','${ids.owned}'); END $f$;
    UPDATE public.user_product_access SET access_expires_at=now()+interval '10 days'
      WHERE user_id='${ids.buyer}' AND product_id='${ids.owned}';
    ${body.replace(/\{(\w+)\}/g, (_, name: keyof typeof ids) => ids[name])}
    ROLLBACK;`;
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'], {
    input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
}

const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
const where = (product: string) => `FROM public.user_product_access a WHERE a.user_id='{buyer}' AND a.product_id='{${product}}'`;
const has = (product: string) => `EXISTS(SELECT 1 ${where(product)})`;
const field = (product: string, column: string) => `(SELECT a.${column} ${where(product)})`;
const grantBundle = `SELECT count(*) FROM public.mutate_access('grant','{buyer}','{bundle}',NULL,
  jsonb_build_object('access_duration_days',7,'access_expires_at',now()+interval '7 days'),'{"type":"user","id":"{admin}"}'::jsonb);`;

describe('administrator grant of a bundle', () => {
  it('grants every component with the period a purchase gives it @W464', () => {
    expect(() => run(`${grantBundle}
      ${assert(`${has('timed')}`, 'Timed component must be granted')}
      ${assert(`${field('timed', 'access_expires_at')} BETWEEN now()+interval '30 days'-interval '1 minute' AND now()+interval '30 days'+interval '1 minute'`, 'Timed component keeps its own 30 days, not the bundle term')}
      ${assert(`${field('timed', 'grant_source')} = 'bundle'`, 'Component grant is a bundle grant')}
      ${assert(`${has('forever')} AND ${field('forever', 'access_expires_at')} IS NULL`, 'Component without a period is permanent')}
      ${assert(`${field('owned', 'access_expires_at')} BETWEEN now()+interval '40 days'-interval '1 minute' AND now()+interval '40 days'+interval '1 minute'`, 'An active component is extended by its period')}
      ${assert(`${field('bundle', 'access_expires_at')} BETWEEN now()+interval '7 days'-interval '1 minute' AND now()+interval '7 days'+interval '1 minute'`, 'Bundle keeps the requested term')}`)).not.toThrow();
  });

  it('returns only the bundle access to the caller @W464', () => {
    expect(run(grantBundle).trim()).toBe('1');
  });

  it('records an audit entry and an access.granted event for each component in the same transaction @W464', () => {
    expect(() => run(`${grantBundle}
      ${assert(`(SELECT count(*) FROM public.audit_log l WHERE l.table_name='user_product_access' AND l.operation='INSERT'
        AND l.new_values->>'user_id'='{buyer}' AND l.new_values->>'product_id' IN ('{timed}','{forever}')) = 2`, 'Each new component needs an audit entry')}
      ${assert(`(SELECT count(*) FROM public.business_events e WHERE e.event_type='access.granted'
        AND e.product_id IN ('{timed}','{forever}') AND e.payload::text LIKE '%{buyer}%') = 2`, 'Each new component needs an access.granted event')}`)).not.toThrow();
  });

  it('expands the bundle through the audited panel grant too @W464', () => {
    expect(() => run(`SELECT count(*) FROM public.mutate_access_audited('grant','{buyer}','{bundle}',NULL,
        '{}'::jsonb,'{"type":"user","id":"{admin}"}'::jsonb,'{"source":"panel"}'::jsonb);
      ${assert(`${has('timed')} AND ${has('forever')}`, 'Panel grant must grant the components')}
      ${assert(`${field('bundle', 'access_expires_at')} IS NULL`, 'Bundle without a term is permanent')}`)).not.toThrow();
  });

  it('leaves the components when the administrator revokes the bundle, as before @W464', () => {
    expect(() => run(`${grantBundle}
      SELECT count(*) FROM public.mutate_access('revoke','{buyer}','{bundle}',NULL,'{}'::jsonb,'{"type":"user","id":"{admin}"}'::jsonb);
      ${assert(`NOT ${has('bundle')}`, 'Bundle must be revoked')}
      ${assert(`${has('timed')} AND ${has('forever')}`, 'Components stay')}`)).not.toThrow();
  });
});
