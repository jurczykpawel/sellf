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
    timed: randomUUID(), forever: randomUUID(), owned: randomUUID(), short: randomUUID(), second: randomUUID(), order: randomUUID(), sub: randomUUID(),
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
      ('${ids.owned}','Owned','w464-owned-${ids.key}',10,'PLN',false,30),
      ('${ids.short}','Short','w464-short-${ids.key}',10,'PLN',false,3),
      ('${ids.second}','Second','w464-second-${ids.key}',40,'PLN',true,NULL);
    INSERT INTO public.bundle_items(bundle_product_id,component_product_id,display_order) VALUES
      ('${ids.bundle}','${ids.timed}',0),('${ids.bundle}','${ids.forever}',1),('${ids.bundle}','${ids.owned}',2),
      ('${ids.bundle}','${ids.short}',3),('${ids.second}','${ids.timed}',0);
    DO $f$ BEGIN PERFORM public.grant_product_access_service_role('${ids.buyer}','${ids.owned}'); END $f$;
    UPDATE public.user_product_access SET access_expires_at=now()+interval '10 days'
      WHERE user_id='${ids.buyer}' AND product_id='${ids.owned}';
    ${body.replace(/\{(\w+)\}/g, (match, name: keyof typeof ids) => ids[name] ?? match)}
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
const actor = `'{"type":"user","id":"{admin}"}'::jsonb`;
const grant = (bundle: string, days: number | null) => `SELECT count(*) FROM public.mutate_access('grant','{buyer}','{${bundle}}',NULL,
  ${days === null ? `'{}'::jsonb` : `jsonb_build_object('access_duration_days',${days},'access_expires_at',now()+interval '${days} days')`},${actor});`;
const grantBundle = grant('bundle', 7);
const revoke = (product: string) => `SELECT count(*) FROM public.mutate_access('revoke','{buyer}','{${product}}',NULL,'{}'::jsonb,${actor});`;
const setEnd = (product: string, days: number | null) => `SELECT count(*) FROM public.mutate_access('update','{buyer}',NULL,
  (SELECT a.id ${where(product)}),jsonb_build_object('access_expires_at',${days === null ? 'NULL' : `now()+interval '${days} days'`}),${actor});`;
const endsIn = (product: string, days: number) => assert(`${field(product, 'access_expires_at')} BETWEEN now()+interval '${days} days'-interval '1 minute' AND now()+interval '${days} days'+interval '1 minute'`, `${product} must end in ${days} days`);
const permanent = (product: string) => assert(`${has(product)} AND ${field(product, 'access_expires_at')} IS NULL`, `${product} must be permanent`);
const gone = (product: string) => assert(`NOT ${has(product)}`, `${product} must be gone`);
// A paid order of one component and its full refund, as the webhook runs them.
const buy = (product: string) => `INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status)
    VALUES('{order}','{${product}}','{buyer}','w464-buyer-{key}@example.com','cs_w464_{key}',1000,'PLN','completed');
  SELECT public.grant_product_and_bundle_components('{buyer}','{${product}}',NULL,'{order}');`;
const refund = (product: string) => `UPDATE public.payment_transactions SET status='refunded', refunded_amount=amount WHERE id='{order}';
  SELECT public.revoke_order_product_access('{order}','{buyer}','{${product}}');`;
const passes = (body: string) => expect(() => run(body)).not.toThrow();

describe('administrator grant of a bundle', () => {
  it('ends each component with the bundle, or earlier with its own period @W464b', () => {
    passes(`${grantBundle}
      ${endsIn('timed', 7)} ${endsIn('forever', 7)} ${endsIn('short', 3)} ${endsIn('bundle', 7)}
      ${assert(`${field('timed', 'grant_source')} = 'bundle'`, 'Component grant is a bundle grant')}`);
  });

  it('gives each component its own period when the bundle has no term @W464b', () => {
    passes(`${grant('bundle', null)}
      ${endsIn('timed', 30)} ${permanent('forever')} ${endsIn('short', 3)} ${endsIn('owned', 40)} ${permanent('bundle')}`);
  });

  it('does not shorten or stretch a component the buyer already has beyond the bundle term @W464b', () => {
    passes(`${grantBundle} ${endsIn('owned', 10)}`);
  });

  it('returns only the bundle access to the caller @W464', () => {
    expect(run(grantBundle).trim()).toBe('1');
  });

  it('records an audit entry and an access.granted event naming the administrator for each component @W464b', () => {
    passes(`${grantBundle}
      ${assert(`(SELECT count(*) FROM public.audit_log l WHERE l.table_name='user_product_access' AND l.performed_by='{admin}'
        AND l.new_values->>'product_id' IN ('{timed}','{forever}') AND l.new_values->'actor'->>'id'='{admin}') = 2`, 'Each component needs an audit entry of the administrator')}
      ${assert(`(SELECT count(*) FROM public.business_events e WHERE e.event_type='access.granted'
        AND e.product_id IN ('{timed}','{forever}') AND e.payload->'customer'->>'userId'='{buyer}' AND e.payload->'actor'->>'id'='{admin}') = 2`, 'Each component needs an access.granted event of the administrator')}`);
  });

  it('records an API key actor in the component audit entry @W464b', () => {
    passes(`SELECT count(*) FROM public.mutate_access('grant','{buyer}','{bundle}',NULL,'{}'::jsonb,'{"type":"api_key","id":"{second}"}'::jsonb);
      ${assert(`EXISTS(SELECT 1 FROM public.audit_log l WHERE l.performed_by IS NULL AND l.new_values->>'product_id'='{forever}'
        AND l.new_values->'actor'->>'id'='{second}')`, 'The API key must be named')}`);
  });

  it('expands the bundle through the audited panel grant too @W464', () => {
    passes(`SELECT count(*) FROM public.mutate_access_audited('grant','{buyer}','{bundle}',NULL,
        '{}'::jsonb,${actor},'{"source":"panel"}'::jsonb);
      ${assert(`${has('timed')} AND ${has('forever')}`, 'Panel grant must grant the components')}`);
  });
});

describe('revoking and changing a bundle granted by hand', () => {
  it('takes away the components the grant gave, keeps the ones the buyer had @W464b', () => {
    passes(`${grantBundle} ${revoke('bundle')}
      ${gone('bundle')} ${gone('timed')} ${gone('forever')} ${gone('short')} ${endsIn('owned', 10)}
      ${assert(`(SELECT count(*) FROM public.business_events e WHERE e.event_type='access.revoked' AND e.product_id='{forever}' AND e.payload->'actor'->>'id'='{admin}') = 1`, 'Revocation event needs the administrator')}
      ${assert(`EXISTS(SELECT 1 FROM public.audit_log l WHERE l.operation='DELETE' AND l.performed_by='{admin}' AND l.old_values->>'product_id'='{forever}')`, 'Revocation needs an audit entry')}`);
  });

  it('takes the grant period back from a component the buyer already had @W464b', () => {
    passes(`${grant('bundle', null)} ${revoke('bundle')} ${endsIn('owned', 10)}`);
  });

  it('keeps a component granted separately by hand before the bundle @W464b', () => {
    passes(`SELECT count(*) FROM public.mutate_access('grant','{buyer}','{forever}',NULL,'{}'::jsonb,${actor});
      ${grantBundle} ${revoke('bundle')} ${permanent('forever')}`);
  });

  it('keeps a component bought after the bundle grant, with its own period @W464b', () => {
    passes(`${grantBundle} ${buy('timed')} ${endsIn('timed', 37)} ${revoke('bundle')} ${endsIn('timed', 30)}`);
  });

  it('keeps a component another bundle granted by hand still gives @W464b', () => {
    passes(`${grantBundle} ${grant('second', 20)} ${endsIn('timed', 20)} ${revoke('bundle')} ${endsIn('timed', 20)} ${gone('forever')}
      ${revoke('second')} ${gone('timed')}`);
  });

  it('leaves alone a component whose end the administrator set afterwards @W464b', () => {
    passes(`${grantBundle} ${setEnd('forever', 50)} ${setEnd('bundle', 2)} ${endsIn('forever', 50)} ${endsIn('timed', 2)}
      ${revoke('bundle')} ${endsIn('forever', 50)}`);
  });

  it('moves the components with the bundle end, within their own periods @W464b', () => {
    passes(`${grantBundle}
      ${setEnd('bundle', 60)} ${endsIn('timed', 30)} ${endsIn('forever', 60)} ${endsIn('short', 3)} ${endsIn('owned', 40)}
      ${setEnd('bundle', 2)} ${endsIn('timed', 2)} ${endsIn('forever', 2)} ${endsIn('owned', 10)}
      ${setEnd('bundle', null)} ${endsIn('timed', 30)} ${permanent('forever')}`);
  });

  it('follows the recorded grant, not the bundle composition of today @W464b', () => {
    passes(`${grantBundle} DELETE FROM public.bundle_items WHERE bundle_product_id='{bundle}';
      ${revoke('bundle')} ${gone('forever')}`);
  });

  it('is never shortened by a refund of an order @W464b', () => {
    passes(`${grantBundle} ${buy('timed')} ${refund('timed')} ${endsIn('timed', 7)}`);
    passes(`${buy('forever')} ${grantBundle} ${refund('forever')} ${endsIn('forever', 7)}`);
  });
});

describe('a component the buyer also has from a subscription or a claim of their own', () => {
  // The buyer subscribes to "forever" (no period of its own); the webhook handler ends the subscription.
  const subscribe = (status = 'active') => `INSERT INTO public.subscriptions(id,user_id,product_id,stripe_customer_id,stripe_subscription_id,status,current_period_end)
      VALUES('{sub}','{buyer}','{forever}','cus_w468_{key}','sub_w468_{key}','${status}',now()+interval '10 days');`;
  const subscribed = `${subscribe()} INSERT INTO public.user_product_access(user_id,product_id,subscription_id,grant_source)
      VALUES('{buyer}','{forever}','{sub}','subscription');`;
  const endSubscription = (paidDays: number | null) => `UPDATE public.subscriptions SET status='canceled',
      paid_access_expires_at=${paidDays === null ? 'NULL' : `now()+interval '${paidDays} days'`} WHERE id='{sub}';
    SELECT public.release_subscription_bundle_component((SELECT a.id ${where('forever')}),'{sub}');`;
  const asBuyer = `SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"{buyer}"}';`;
  const asService = `SET LOCAL request.jwt.claims='{"role":"service_role"}';`;
  const claimFree = (product: string) => `UPDATE public.products SET price=0 WHERE id='{${product}}';
    ${asBuyer} SELECT public.grant_free_product_access('w464-${product}-{key}'); ${asService}`;

  it('keeps a subscribed component until the bundle term when the subscription ends first @W468a', () => {
    passes(`${subscribed} ${grant('bundle', 60)} ${endSubscription(10)}
      ${endsIn('forever', 60)} ${assert(`${field('forever', 'subscription_id')} IS NULL`, 'The ended subscription no longer owns the access')}
      ${revoke('bundle')} ${endsIn('forever', 10)}`);
  });

  it('keeps it until the bundle term also when the subscription ends without a paid period @W468a', () => {
    passes(`${subscribed} ${grant('bundle', 60)} ${endSubscription(null)} ${endsIn('forever', 60)} ${revoke('bundle')} ${gone('forever')}`);
  });

  it('keeps it until the bundle term when the subscription started after the bundle grant @W468a', () => {
    passes(`${subscribe()} ${grant('bundle', 60)}
      UPDATE public.user_product_access SET subscription_id='{sub}', access_expires_at=NULL, access_granted_at=now()
        WHERE user_id='{buyer}' AND product_id='{forever}';
      ${endSubscription(10)} ${endsIn('forever', 60)}`);
  });

  it('leaves a subscription access no bundle links to the handler @W468a', () => {
    passes(`${subscribed}
      ${assert(`NOT public.release_subscription_bundle_component((SELECT a.id ${where('forever')}),'{sub}')`, 'Nothing to release without a bundle link')}
      ${assert(`${field('forever', 'subscription_id')} = '{sub}'`, 'The subscription still owns the access')}`);
  });

  it('keeps a free component the buyer claimed during the bundle after the bundle is revoked @W468a', () => {
    passes(`${grantBundle} ${claimFree('timed')} ${claimFree('forever')} ${endsIn('timed', 30)}
      ${revoke('bundle')} ${endsIn('timed', 30)} ${permanent('forever')}`);
  });

  it('does not let a claim outside the window outlive the bundle @W468c', () => {
    passes(`${grantBundle} UPDATE public.products SET available_until=now()-interval '1 day' WHERE id='{forever}';
      ${claimFree('forever')} ${revoke('bundle')} ${gone('forever')}`);
  });

  it('does not let a claim of a component that is no longer one-time outlive the bundle @W468c', () => {
    // A state older shops can hold: the guard against it (W481) only stops new changes.
    passes(`ALTER TABLE public.products DISABLE TRIGGER guard_bundle_component_shape_trigger;
      UPDATE public.products SET product_type='subscription', recurring_price=10, billing_interval='month', billing_interval_count=1
        WHERE id='{forever}';
      ALTER TABLE public.products ENABLE TRIGGER guard_bundle_component_shape_trigger;
      ${grantBundle} ${claimFree('forever')} ${revoke('bundle')} ${gone('forever')}`);
  });

  it('keeps a full-discount coupon unused while the bundle gives the component @W468c', () => {
    const claimWithCoupon = `${asBuyer} SELECT public.grant_free_product_access('w464-forever-{key}',NULL,'W468C{key}'); ${asService}`;
    const uses = (count: number) => assert(`(SELECT current_usage_count FROM public.coupons WHERE code=upper('W468C{key}')) = ${count}
      AND (SELECT count(*) FROM public.coupon_redemptions WHERE user_id='{buyer}') = ${count}`, `The coupon must be used ${count} times`);
    passes(`INSERT INTO public.coupons(code,discount_type,discount_value) VALUES(upper('W468C{key}'),'percentage',100);
      ${grantBundle} ${claimWithCoupon} ${uses(0)} ${revoke('bundle')} ${gone('forever')}
      ${claimWithCoupon} ${permanent('forever')} ${uses(1)}`);
  });

  it('records a claim made during the bundle once @W468a', () => {
    passes(`${grantBundle} ${claimFree('forever')} ${claimFree('forever')} ${claimFree('forever')}
      ${assert(`${field('forever', 'version')} <= 3`, 'Repeated claims must not rewrite the access')}`);
  });
});

describe('audit and limits of component changes', () => {
  // Each change has the access trigger's row (the data, no actor) and one entry naming who made it.
  const namedEntries = (product: string, operation: string) => `(SELECT count(*) FROM public.audit_log l
    WHERE l.performed_by='{admin}' AND l.operation='${operation}' AND coalesce(l.new_values, l.old_values)->>'product_id'='{${product}}')`;

  it('names the administrator once per component change @W468a', () => {
    passes(`${grantBundle} ${assert(`${namedEntries('timed', 'INSERT')} = 1`, 'One grant, one entry naming the administrator')}
      ${setEnd('bundle', 2)} ${assert(`${namedEntries('timed', 'UPDATE')} = 1`, 'One change of the end, one entry')}
      ${revoke('bundle')} ${assert(`${namedEntries('timed', 'DELETE')} = 1`, 'One revoke, one entry')}`);
  });

  it('brings a component back when an expired bundle is extended, within its own period from the grant @W468a', () => {
    passes(`${grantBundle}
      SELECT set_config('sellf.access_recompute','on',true);
      UPDATE public.user_product_access SET access_granted_at=now()-interval '8 days', access_expires_at=now()-interval '1 day'
        WHERE user_id='{buyer}' AND product_id IN ('{bundle}','{forever}','{timed}','{short}');
      SELECT set_config('sellf.access_recompute','',true);
      UPDATE public.bundle_manual_components SET granted_at=now()-interval '8 days';
      ${setEnd('bundle', 20)} ${endsIn('forever', 20)} ${endsIn('timed', 20)}
      ${assert(`${field('short', 'access_expires_at')} < now()`, 'A component whose own period ran out stays expired')}`);
  });

  it('logs a component that keeps failing at most once per claim and allowed retry @W468a', () => {
    const tries = Array.from({ length: 25 }, () => `${claimAgain}`).join('\n');
    passes(`${free} ${block} ${claimAgain} ${tries}
      ${assert(`(SELECT count(*) FROM public.admin_actions x WHERE x.action='bundle_component_grant_failure' AND x.details->>'user_id'='{buyer}') <= 21`, 'Repeated claims must not log without limit')}`);
  });

  it('refuses a component retry over its own limit and leaves the claim limit alone @W468c', () => {
    passes(`${free} ${block} ${claimAgain} ${Array.from({ length: 20 }, () => claimAgain).join('\n')}
      SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"{buyer}"}';
      ${assert(`NOT public.grant_free_product_access('w464-bundle-{key}')`, 'A retry over the limit must not claim success')}
      SET LOCAL request.jwt.claims='{"role":"service_role"}';
      ${assert(`(SELECT sum(call_count) FROM public.rate_limits WHERE user_id='{buyer}' AND function_name='grant_free_product_access') = 1`, 'Retries must not spend the claim limit')}`);
  });
});

const block = `CREATE FUNCTION pg_temp.refuse() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
    IF NEW.product_id='{forever}' THEN RAISE EXCEPTION 'blocked'; END IF; RETURN NEW; END $f$;
  CREATE TRIGGER aa_w464_refuse BEFORE INSERT ON public.user_product_access FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse();`;
const free = `UPDATE public.products SET price=0 WHERE id='{bundle}';`;
const claimAgain = `SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"{buyer}"}'; SELECT public.grant_free_product_access('w464-bundle-{key}');
  SET LOCAL request.jwt.claims='{"role":"service_role"}';`;

describe('a component that cannot be granted', () => {
  const asBuyer = `SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"{buyer}"}';`;
  const claim = `${asBuyer} SELECT public.grant_free_product_access('w464-bundle-{key}');
    SET LOCAL request.jwt.claims='{"role":"service_role"}';`;


  const noTrigger = `DROP TRIGGER aa_w464_refuse ON public.user_product_access;`;

  it('does not add the missing components after the bundle left its free window @W481', () => {
    passes(`${free} ${block} ${claim} ${gone('forever')} ${noTrigger}
      UPDATE public.products SET available_until=now()-interval '1 day' WHERE id='{bundle}';
      ${claim} ${gone('forever')}`);
  });

  it('does not add the missing components when the bundle is no longer a one-time product @W481', () => {
    passes(`${free} ${block} ${claim} ${gone('forever')} ${noTrigger}
      ALTER TABLE public.products DISABLE TRIGGER enforce_product_type_immutable_after_sale;
      UPDATE public.products SET product_type='subscription', price=0, recurring_price=10, billing_interval='month', billing_interval_count=1 WHERE id='{bundle}';
      ${claim} ${gone('forever')}`);
  });

  it('adds nothing for a partial coupon or a bundle that is no longer free @W481', () => {
    passes(`${free} ${block} ${claim} ${gone('forever')} ${noTrigger}
      INSERT INTO public.coupons(code,discount_type,discount_value) VALUES(upper('W481P{key}'),'percentage',50);
      UPDATE public.products SET price=40 WHERE id='{bundle}';
      ${asBuyer} ${assert(`NOT public.grant_free_product_access('w464-bundle-{key}',NULL,'W481P{key}')`, 'A partial coupon must not claim')}
      ${assert(`NOT public.grant_free_product_access('w464-bundle-{key}')`, 'A paid bundle must not be claimed for free')}
      SET LOCAL request.jwt.claims='{"role":"service_role"}';
      ${gone('forever')}`);
  });

  it('keeps the saved request when a claim changed nothing @W481', () => {
    const request = `(SELECT claimed_at IS NULL FROM public.free_grant_contexts WHERE email='w464-buyer-{key}@example.com' AND product_id='{forever}')`;
    passes(`INSERT INTO public.coupons(code,discount_type,discount_value) VALUES(upper('W481C{key}'),'percentage',100);
      ${grantBundle} UPDATE public.products SET price=10 WHERE id='{forever}';
      CREATE TEMP TABLE ctx AS SELECT public.prepare_free_grant('w464-buyer-{key}@example.com','{forever}','{}'::jsonb) AS id;
      ${asBuyer} SELECT public.grant_free_with_context('w464-forever-{key}','W481C{key}',(SELECT id FROM ctx))::text;
      SET LOCAL request.jwt.claims='{"role":"service_role"}';
      ${assert(request, 'A claim that gave no source of its own must not use up the saved request')}`);
  });

  it('is granted by claiming the free bundle again, without extending the others @W464b', () => {
    passes(`${free} ${block} ${claim}
      ${gone('forever')} ${endsIn('timed', 30)}
      ${assert(`EXISTS(SELECT 1 FROM public.admin_actions x WHERE x.action='bundle_component_grant_failure' AND x.details->>'user_id'='{buyer}')`, 'The failure must be logged')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.rate_limits r WHERE r.function_name='log_admin_action_user' AND r.user_id='{buyer}')`, 'The log must not use the buyer limit')}
      DROP TRIGGER aa_w464_refuse ON public.user_product_access;
      ${claim} ${permanent('forever')} ${endsIn('timed', 30)} ${endsIn('owned', 40)}`);
  });
});
