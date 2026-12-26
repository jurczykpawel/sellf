/** Rare outcomes of a paid order: a grant that fails, an add-on disputed beside a subscription, coupon address case. */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { access, cleanup, plan, shop, sql } from './subscription-access/shop';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
afterAll(cleanup);

const assert = (condition: string, message: string) =>
  `DO $t$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $t$;`;

/** Everything is rolled back; `broken` makes every access insert of that product fail. */
function scenario(broken: 'main' | 'addon' | null, body: (ids: Record<'main' | 'addon' | 'buyer' | 'tx' | 'email', string>) => string) {
  const ids = { main: randomUUID(), addon: randomUUID(), buyer: randomUUID(), tx: randomUUID(), email: '' };
  ids.email = `d1-${ids.buyer.slice(0, 8)}@example.com`;
  const product = (id: string) => `('${id}','D1','d1-${id.slice(0, 8)}',40,'PLN')`;
  return sql(`BEGIN;
    INSERT INTO public.products(id,name,slug,price,currency) VALUES ${product(ids.main)},${product(ids.addon)};
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${ids.buyer}','${ids.email}',now());
    INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,amount,currency,status)
      VALUES('${ids.tx}','${ids.main}','${ids.email}','cs_test_${ids.tx.replaceAll('-', '')}',8000,'PLN','completed');
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
      VALUES('${ids.tx}','${ids.main}','main_product',1,40,40,'PLN','D1'),('${ids.tx}','${ids.addon}','order_bump',1,40,40,'PLN','D1');
    ${broken ? `CREATE FUNCTION public.d1_break() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'broken'; END $f$;
    CREATE TRIGGER d1_break BEFORE INSERT ON public.user_product_access FOR EACH ROW
      WHEN (NEW.product_id='${ids[broken]}') EXECUTE FUNCTION public.d1_break();` : ''}
    ${body(ids)} ROLLBACK;`);
}

describe('a grant that fails is not reported as done', () => {
  it('answers success false when the main product gets no access', () => {
    expect(() => scenario('main', ({ buyer, main, tx }) => assert(
      `public.grant_product_and_bundle_components('${buyer}','${main}',NULL,'${tx}')->>'success'='false'`,
      'the wrapper reported success'))).not.toThrow();
  });
  it('keeps a disabled product answering as before', () => {
    expect(() => scenario(null, ({ buyer, main }) => `UPDATE public.products SET is_active=false WHERE id='${main}';
      ${assert(`public.grant_product_and_bundle_components('${buyer}','${main}')->>'success'='true'`, 'a disabled product changed')}`)).not.toThrow();
  });
  it.each(['main', 'addon'] as const)('leaves the guest purchase unclaimed when the %s grant fails, and a retry finishes it', (broken) => {
    expect(() => scenario(broken, ({ buyer, main, tx, email }) => `
      INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,session_id,transaction_id)
        SELECT '${email}','${main}',80,session_id,id FROM public.payment_transactions WHERE id='${tx}';
      ${assert(`public.claim_guest_purchases_for_user('${buyer}')->>'claimed_count'='0'`, 'a failed claim was counted')}
      ${assert(`(SELECT claimed_at IS NULL FROM public.guest_purchases WHERE transaction_id='${tx}')`, 'purchase marked claimed')}
      DROP TRIGGER d1_break ON public.user_product_access;
      ${assert(`public.claim_guest_purchases_for_user('${buyer}')->>'claimed_count'='2'`, 'retry did not finish')}
      ${assert(`(SELECT count(*)=2 FROM public.user_product_access WHERE user_id='${buyer}')`, 'access missing')}`)).not.toThrow();
  });
  it('does not mark a purchase claimed when the buyer returns from payment and the grant fails', () => {
    expect(() => scenario('main', ({ buyer, main, addon, tx, email }) => `
      INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,session_id,transaction_id)
        SELECT '${email}','${main}',80,session_id,id FROM public.payment_transactions WHERE id='${tx}';
      SET LOCAL request.jwt.claims='{"role":"service_role"}';
      CREATE TEMP TABLE answer AS SELECT public._process_stripe_payment_completion_with_bump_impl(session_id,'${main}','${email}',80,'PLN',
        NULL,'${buyer}',ARRAY['${addon}']::uuid[]) AS r FROM public.payment_transactions WHERE id='${tx}';
      ${assert(`(SELECT r->>'access_granted'='false' FROM answer)`, 'access reported as granted')}
      ${assert(`(SELECT claimed_at IS NULL FROM public.guest_purchases WHERE transaction_id='${tx}')`, 'purchase marked claimed')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.user_product_access WHERE user_id='${buyer}')`, 'half a grant stayed')}`)).not.toThrow();
  });
});

describe('an add-on bought beside a running, cancelled subscription', () => {
  it('loses only the time the lost order added, and a won one keeps it', async () => {
    for (const [status, left] of [['lost', '30'], ['won', '90']]) {
      const s = shop(), other = shop();
      const sub = plan(s);
      await sub.bought();
      await sub.end();
      const tx = randomUUID();
      sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status)
          VALUES('${tx}','${other.product}','${s.buyer}','${s.email}','cs_test_${tx.replaceAll('-', '')}',4900,'PLN','completed');
        INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name,access_duration_override)
          VALUES('${tx}','${s.product}','order_bump',1,49,49,'PLN','Plan',60);
        SELECT public.grant_product_and_bundle_components('${s.buyer}','${s.product}',60,'${tx}');`);
      expect(access(s)).toBe('90');
      sql(`SELECT public.apply_payment_dispute('${tx}','du_${tx}','needs_response',false,'fraudulent',4900,'pln',now())`);
      sql(`SELECT public.apply_payment_dispute('${tx}','du_${tx}','${status}',true,'fraudulent',4900,'pln',now())`);
      expect([status, access(s)]).toEqual([status, left]);
    }
  });
});

describe('a coupon limit per person ignores the case of the address', () => {
  it('stores a redemption lower case and counts it', () => {
    expect(() => scenario(null, ({ main, tx }) => `
      CREATE TEMP TABLE code AS WITH c AS (INSERT INTO public.coupons(code,discount_type,discount_value,usage_limit_per_user)
        VALUES('D1-${tx.slice(0, 8).toUpperCase()}','percentage',10,1) RETURNING id) SELECT id FROM c;
      INSERT INTO public.coupon_redemptions(coupon_id,customer_email,transaction_id,discount_amount)
        SELECT id,'  Mixed.Case@Example.com ','${tx}',4 FROM code;
      ${assert(`(SELECT customer_email='mixed.case@example.com' FROM public.coupon_redemptions WHERE transaction_id='${tx}')`, 'stored as typed')}
      SET LOCAL request.jwt.claims='{"role":"service_role"}';
      ${assert(`(SELECT public._reserve_coupon(id,'${main}','MIXED.case@example.com','PLN',false)->>'valid'='false' FROM code)`, 'limit not counted')}`)).not.toThrow();
  });
});
