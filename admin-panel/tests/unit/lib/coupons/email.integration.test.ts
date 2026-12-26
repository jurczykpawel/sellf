import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../../helpers/database-container';

function query(sql: string) {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1'], {
    input: `BEGIN; ${sql} ROLLBACK;`, encoding: 'utf8',
  }).trim();
}

it('stores one lowercase address on insert and update', () => {
  const code = randomUUID();
  expect(query(`
    INSERT INTO public.coupons(code, discount_type, discount_value, allowed_emails)
    VALUES ('${code}', 'percentage', 20, '["Jan@Example.com"]') RETURNING allowed_emails;
    UPDATE public.coupons SET allowed_emails = '[" A@B.pl ", "a@b.pl"]'
    WHERE code = '${code}' RETURNING allowed_emails;
  `)).toBe('["jan@example.com"]\n["a@b.pl"]');
});

it('finds and reserves the discount for the lowercase buyer address', () => {
  const key = randomUUID();
  const email = key + '@example.com';
  expect(query(`
    SET LOCAL request.jwt.claim.role = 'service_role';
    INSERT INTO public.coupons(code, discount_type, discount_value, allowed_emails)
    VALUES ('${key}', 'percentage', 20, jsonb_build_array('${email.toUpperCase()}'));
    SELECT public.find_auto_apply_coupon('${email}', '${key}') ->> 'code';
    SELECT public.verify_coupon('${key}', '${key}', '${email}') ->> 'discount_value';
    SELECT count(*) FROM public.coupon_reservations WHERE customer_email = '${email}';
  `)).toBe(`${key}\n20\n1`);
});

it('upgrades both free OTO codes and still rejects new duplicates', () => {
  const offer = randomUUID();
  const migration = readFileSync('../supabase/migrations/20261225090000_release_2026_12_7.sql', 'utf8')
    .split('-- BEGIN coupon emails')[1]?.split('-- END coupon emails')[0] ?? '';
  expect(query(`
    CREATE TEMP TABLE coupons (LIKE public.coupons INCLUDING DEFAULTS);
    ALTER TABLE coupons DROP COLUMN IF EXISTS legacy_oto_duplicate;
    CREATE UNIQUE INDEX idx_coupons_oto_free_unique ON coupons (oto_offer_id, allowed_emails, coupon_role)
      WHERE source_transaction_id IS NULL AND is_oto_coupon;
    INSERT INTO coupons(code, discount_type, discount_value, allowed_emails, is_oto_coupon, oto_offer_id, coupon_role)
    SELECT gen_random_uuid(), 'percentage', 20, jsonb_build_array(email), true, '${offer}', 'upsell'
    FROM unnest(ARRAY['Jan@Example.com','jan@example.com']) email;
    ${migration.replaceAll('public.coupons', 'coupons').replaceAll('public.idx_', 'pg_temp.idx_')}
    INSERT INTO coupons(code, discount_type, discount_value, allowed_emails, is_oto_coupon, oto_offer_id, coupon_role)
    VALUES (gen_random_uuid(), 'percentage', 20, '["JAN@example.com"]', true, '${offer}', 'upsell') ON CONFLICT DO NOTHING;
    SELECT count(*), count(*) FILTER (WHERE allowed_emails = '["jan@example.com"]') FROM coupons;
  `)).toBe('2|2');
});
