/** #137: a token carries the order, so a manual revoke turns off every license of that order, in one transaction. */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

function run(body: (ids: Record<string, string>) => string): void {
  const ids = Object.fromEntries(['seller', 'courseProduct', 'ebookProduct', 'course', 'ebook', 'other'].map(k => [k, randomUUID()]));
  const tag = ids.seller.slice(0, 8);
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email) VALUES('${ids.seller}','seller-${tag}@example.com');
    INSERT INTO public.products(id,name,slug,price,currency) VALUES
      ('${ids.courseProduct}','Course ${tag}','course-${tag}',11,'PLN'),('${ids.ebookProduct}','Ebook ${tag}','ebook-${tag}',5,'PLN');
    INSERT INTO public.issued_licenses(id,seller_id,original_seller_id,product_id,email,order_id,kid,license_key,expires_at) VALUES
      ('${ids.course}','${ids.seller}','${ids.seller}','${ids.courseProduct}','buyer-${tag}@example.com','order_${tag}','kid','e30.sig1',now()+interval '30 days'),
      ('${ids.ebook}','${ids.seller}','${ids.seller}','${ids.ebookProduct}','buyer-${tag}@example.com','order_${tag}','kid','e30.sig2',now()+interval '30 days'),
      ('${ids.other}','${ids.seller}','${ids.seller}','${ids.ebookProduct}','buyer-${tag}@example.com','other_${tag}','kid','e30.sig3',now()+interval '30 days');
    ${body(ids)}
    ROLLBACK;`;
  execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}
const assert = (condition: string, message: string) => `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;

describe('manual revocation of one license of a multi-license order (#137)', () => {
  it('revokes every license of the order with its own audit entry and webhook event', () => {
    expect(() => run(ids => `
      CREATE TEMP TABLE result AS SELECT * FROM public.revoke_issued_licenses(ARRAY['${ids.ebook}'::uuid],'${ids.seller}','manual');
      ${assert(`(SELECT count(*)=2 AND count(*) FILTER (WHERE changed)=2 FROM result)`, 'Both licenses of the order must be reported as changed')}
      ${assert(`(SELECT count(*)=2 FROM public.issued_licenses WHERE order_id='order_${ids.seller.slice(0, 8)}' AND revoked_at IS NOT NULL AND revocation_reason='manual')`, 'Both licenses must be revoked as manual')}
      ${assert(`(SELECT revoked_at IS NULL FROM public.issued_licenses WHERE id='${ids.other}')`, 'Another order must stay active')}
      ${assert(`(SELECT count(*)=2 FROM public.business_events WHERE event_type='license.revoked' AND product_id IN ('${ids.courseProduct}','${ids.ebookProduct}'))`, 'Two license.revoked events')}
      ${assert(`(SELECT count(*)=2 FROM public.audit_log WHERE table_name='issued_licenses' AND new_values->>'action'='license_revoked' AND performed_by='${ids.seller}')`, 'Two audit entries')}
      ${assert(`EXISTS(SELECT 1 FROM public.seller_revoked_orders('${ids.seller}',left(encode(extensions.digest('order_${ids.seller.slice(0, 8)}','sha256'),'hex'),4)) o WHERE o.order_hash=encode(extensions.digest('order_${ids.seller.slice(0, 8)}','sha256'),'hex'))`, 'CRL must carry the order hash')}
    `)).not.toThrow();
  });
  it('a repeated revoke of the same order changes nothing', () => {
    expect(() => run(ids => `
      SELECT public.revoke_issued_licenses(ARRAY['${ids.ebook}'::uuid],'${ids.seller}','manual');
      CREATE TEMP TABLE again AS SELECT * FROM public.revoke_issued_licenses(ARRAY['${ids.course}'::uuid],'${ids.seller}','manual');
      ${assert(`(SELECT count(*)=2 AND NOT bool_or(changed) FROM again)`, 'A repeated revoke changes nothing')}
      ${assert(`(SELECT count(*)=2 FROM public.audit_log WHERE table_name='issued_licenses' AND new_values->>'action'='license_revoked' AND performed_by='${ids.seller}')`, 'A repeated revoke adds no audit entries')}
    `)).not.toThrow();
  });
  it('a system revoke of one license (no actor) stays on that license', () => {
    expect(() => run(ids => `
      SELECT public.revoke_issued_licenses(ARRAY['${ids.ebook}'::uuid],NULL,'manual');
      ${assert(`(SELECT revoked_at IS NULL FROM public.issued_licenses WHERE id='${ids.course}')`, 'System revoke must not cascade')}
    `)).not.toThrow();
  });
});
