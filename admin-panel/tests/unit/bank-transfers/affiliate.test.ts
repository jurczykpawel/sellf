/** A commission matures from the day the money came, not from the day the order was placed. */
import { account, elapse, job, markPaid, order, place, product, serviceRole, sql } from './kit';
import { randomUUID } from 'node:crypto';
import { mail } from '../../helpers/shop-checkout';
import { afterAll, describe, expect, it } from 'vitest';

const members: string[] = [], coupons: string[] = [], items: string[] = [];
afterAll(() => {
  const ids = members.map(id => `'${id}'`).join(','), bought = items.map(id => `'${id}'`).join(',');
  sql(`SET session_replication_role=replica;
    DELETE FROM public.affiliate_work WHERE payment_id IN (SELECT id FROM public.payment_transactions WHERE product_id IN (${bought}));
    DELETE FROM public.affiliate_ledger WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_commissions WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_coupon_bindings WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_cocreator_rules WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_rules WHERE product_id IN (${bought});
    DELETE FROM public.affiliate_membership_events WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_memberships WHERE id IN (${ids});`);
});

/** An approved partner (10%) of a non-refundable product, by code or as co-creator. */
async function partner(kind: 'referral' | 'cocreator') {
  const user = await account(mail('partner')), member = randomUUID(), coupon = randomUUID(), code = `A${member.slice(0, 10).toUpperCase()}`;
  const item = (await product({ is_refundable: false })).id;
  members.push(member); items.push(item); coupons.push(coupon);
  sql(`INSERT INTO public.affiliate_memberships(id,user_id,code,status,display_name,accepted_terms_version,accepted_at,creator_terms_version,creator_accepted_at)
      VALUES('${member}','${user}','p-${member.slice(0, 12)}','approved','Side partner','demo-v1',now(),'demo-v1',now());
    INSERT INTO public.affiliate_membership_events(member_id,version,status) SELECT id,version,status FROM public.affiliate_memberships WHERE id='${member}';
    ${kind === 'referral'
      ? `INSERT INTO public.affiliate_rules(product_id,revision,enabled,percentage_bps) VALUES('${item}',1,true,1000);
         INSERT INTO public.coupons(id,code,name,discount_type,discount_value,usage_limit_global) VALUES('${coupon}','${code}','Partner code','percentage',10,1);
         INSERT INTO public.affiliate_coupon_bindings(coupon_id,member_id,version) VALUES('${coupon}','${member}',1);`
      : `INSERT INTO public.affiliate_cocreator_rules(product_id,revision,member_id,percentage_bps) VALUES('${item}',1,'${member}',1000);
         INSERT INTO public.coupons(id,code,name,discount_type,discount_value,usage_limit_global) VALUES('${coupon}','${code}','Shop code','percentage',10,1);`}`);
  return { item, code };
}
function sync(payment: string) {
  const token = randomUUID();
  sql(`${serviceRole}
    UPDATE public.affiliate_work SET status='leased',lease_token='${token}',leased_until=now()+interval '1 minute' WHERE payment_id='${payment}';
    SELECT public.affiliate_apply_sync('${payment}','${token}',requested_generation,now(),false) FROM public.affiliate_work
      WHERE payment_id='${payment}' AND requested_generation>processed_generation;`);
}
/** Days from the booked payment to the commission's maturity, and the program's hold. */
const maturity = (payment: string) => sql(`SELECT string_agg(round(extract(epoch FROM c.eligible_at-t.paid_at)/86400)::text||'/'||c.hold_days,',')
  FROM public.affiliate_commissions c JOIN public.payment_transactions t ON t.id=c.payment_id WHERE c.payment_id='${payment}';`);

describe.each(['referral', 'cocreator'] as const)('%s commission of a transfer paid 35 days after the order', kind => {
  it('is payable a full hold period after the payment', async () => {
    const of = await partner(kind);
    const placed = await place({ productId: of.item, email: mail('buyer'), couponCode: of.code });
    expect(placed.status).toBe(200);
    elapse(placed.id, 35);
    await job(); // the coupon use goes back to the pool; the late payment records it again
    await markPaid(placed.id);
    expect((await order(placed.id)).status).toBe('completed');
    sync(placed.id);
    const [days, hold] = maturity(placed.id).split('/');
    expect(days).toBe(hold);
  });
});
