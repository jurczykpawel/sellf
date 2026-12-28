/** Partner commissions follow partial refunds, and a later refund also takes back manual corrections. */
import { randomUUID } from 'node:crypto';
import { account, administrator, deliver, fakeStripe, product, serviceRole, sql } from '../refund-state/shop';
import { dispute } from './kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let admin = '';
const members: string[] = [], coupons: string[] = [], items: string[] = [];
beforeAll(async () => {
  admin = await administrator();
  expect(sql('SELECT count(*) FROM public.affiliate_program_versions WHERE enabled;')).not.toBe('0');
});
// Commissions keep their order, so they go first; the ledger is append-only for everyone else.
afterAll(() => {
  const ids = members.map(id => `'${id}'`).join(',');
  sql(`SET session_replication_role=replica;
    DELETE FROM public.affiliate_work WHERE payment_id IN (SELECT id FROM public.payment_transactions
      WHERE product_id IN (${items.map(id => `'${id}'`).join(',')}));
    DELETE FROM public.affiliate_ledger WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_commissions WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_coupon_bindings WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_cocreator_rules WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_rules WHERE product_id IN (${items.map(id => `'${id}'`).join(',')});
    DELETE FROM public.affiliate_membership_events WHERE member_id IN (${ids});
    DELETE FROM public.affiliate_memberships WHERE id IN (${ids});`);
  coupons.forEach(id => sql(`DELETE FROM public.coupon_redemptions WHERE coupon_id='${id}'; DELETE FROM public.coupons WHERE id='${id}';`));
});

/** An approved partner with a code, and a product paying them `rule` percent. */
async function partner(kind: 'referral' | 'cocreator') {
  const email = `partner-${randomUUID()}@example.com`, user = await account(email);
  const member = randomUUID(), coupon = randomUUID(), item = product('Side commission'), code = member.slice(0, 12);
  members.push(member);
  items.push(item);
  sql(`UPDATE public.products SET is_refundable=false WHERE id='${item}';`);
  sql(`INSERT INTO public.affiliate_memberships(id,user_id,code,status,display_name,accepted_terms_version,accepted_at,creator_terms_version,creator_accepted_at)
      VALUES('${member}','${user}','p-${code}','approved','Side partner','demo-v1',now(),'demo-v1',now());
    INSERT INTO public.affiliate_membership_events(member_id,version,status)
      SELECT id,version,status FROM public.affiliate_memberships WHERE id='${member}';`);
  if (kind === 'referral') {
    coupons.push(coupon);
    sql(`INSERT INTO public.affiliate_rules(product_id,revision,enabled,percentage_bps) VALUES('${item}',1,true,1000);
      INSERT INTO public.coupons(id,code,name,discount_type,discount_value,is_active) VALUES('${coupon}','S${code.toUpperCase()}','Side code','percentage',10,true);
      INSERT INTO public.affiliate_coupon_bindings(coupon_id,member_id,version) VALUES('${coupon}','${member}',1);`);
  } else {
    sql(`INSERT INTO public.affiliate_cocreator_rules(product_id,revision,member_id,percentage_bps) VALUES('${item}',1,'${member}',1000);`);
  }
  return { member, coupon, item, kind };
}

/** A paid order of 100.00 PLN that earns the partner 10.00. */
function sale(of: Awaited<ReturnType<typeof partner>>) {
  const id = randomUUID(), pi = `pi_${id.replaceAll('-', '')}`;
  sql(`INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,pricing_snapshot_version,paid_at)
      VALUES('${id}','${of.item}','side-${id}@example.com','cs_test_${pi}','${pi}',10000,'PLN','completed',1,now()-interval '90 days');
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name,net_amount)
      VALUES('${id}','${of.item}','main_product',1,100,100,'PLN','Side commission',10000);
    ${of.kind === 'referral' ? `INSERT INTO public.coupon_redemptions(coupon_id,transaction_id,customer_email,discount_amount,redeemed_at) VALUES('${of.coupon}','${id}','side-${id}@example.com',10,now()-interval '90 days');` : ''}`);
  return { id, pi };
}

/** Runs the queued work of one order, as the worker does after reading its Stripe session. */
function sync(payment: string) {
  const token = randomUUID();
  sql(`${serviceRole}
    UPDATE public.affiliate_work SET status='leased',lease_token='${token}',leased_until=now()+interval '1 minute' WHERE payment_id='${payment}';
    SELECT public.affiliate_apply_sync('${payment}','${token}',requested_generation,(SELECT created_at FROM public.payment_transactions WHERE id='${payment}'),false) FROM public.affiliate_work
      WHERE payment_id='${payment}' AND requested_generation>processed_generation;`);
}
const owed = (payment: string) => Number(sql(`SELECT coalesce(sum(l.amount_minor),0) FROM public.affiliate_ledger l
  JOIN public.affiliate_commissions c ON c.id=l.commission_id WHERE c.payment_id='${payment}';`));
const preview = (member: string) => JSON.parse(sql(`${serviceRole}
  SELECT row_to_json(p) FROM public.affiliate_preview('${member}','PLN',now(),false) p;`)) as { payable_minor: string; sync_required: boolean };
const work = (payment: string) => sql(`SELECT status FROM public.affiliate_work WHERE payment_id='${payment}';`);
const adjust = (payment: string, amount: number, review: boolean) => sql(`${serviceRole}
  SELECT (public.affiliate_manual_adjustment('${admin}',id,version,${amount},'Side decision','side-evidence',${review})).id
  FROM public.affiliate_commissions WHERE payment_id='${payment}';`);

async function refund(stripe: ReturnType<typeof fakeStripe>, pi: string, amount: number) {
  stripe.refund(pi, amount);
  expect(await deliver('charge.refunded', stripe.charge(pi))).toBe(200);
}

describe.each(['referral', 'cocreator'] as const)('a partial refund of a %s order', kind => {
  it.each(['before the first sync', 'after the first sync'])('%s: leaves the commission of the money kept, nothing waiting', async when => {
    const of = await partner(kind), stripe = fakeStripe(), order = sale(of);
    stripe.pay(order.pi);
    if (when === 'after the first sync') sync(order.id);
    await refund(stripe, order.pi, 2000);
    sync(order.id);
    expect(owed(order.id)).toBe(800);
    expect(work(order.id)).toBe('done');
    expect(preview(of.member).sync_required).toBe(false);
  });
});

it('an order whose line arrives already partly refunded is queued for its co-creator', async () => {
  const of = await partner('cocreator'), id = randomUUID();
  sql(`INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,amount,refunded_amount,currency,status)
      VALUES('${id}','${of.item}','side-${id}@example.com','cs_test_${id.replaceAll('-', '')}',10000,2000,'PLN','partially_refunded');
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name,net_amount)
      VALUES('${id}','${of.item}','main_product',1,100,100,'PLN','Side commission',10000);`);
  expect(work(id)).toBe('pending');
  sync(id);
  expect(owed(id)).toBe(800);
});

describe('a manual correction', () => {
  async function restored() {
    const of = await partner('referral'), stripe = fakeStripe(), order = sale(of);
    stripe.pay(order.pi);
    sync(order.id);
    await dispute(stripe, order.pi, 'needs_response');
    sync(order.id);
    await dispute(stripe, order.pi, 'won');
    sync(order.id);
    adjust(order.id, 1000, true);
    expect(preview(of.member).payable_minor).toBe('1000');
    return { of, stripe, order };
  }

  it('is taken back by a full refund made after it', async () => {
    const { of, stripe, order } = await restored();
    await refund(stripe, order.pi, 10000);
    sync(order.id);
    expect(owed(order.id)).toBe(0);
    expect(preview(of.member).payable_minor).toBe('0');
  });

  it('is cut to the commission of the money kept by a partial refund, once', async () => {
    const { stripe, order } = await restored();
    await refund(stripe, order.pi, 2000);
    sync(order.id);
    sql(`UPDATE public.affiliate_work SET requested_generation=requested_generation+1,status='pending' WHERE payment_id='${order.id}';`);
    sync(order.id);
    expect(owed(order.id)).toBe(800);
    expect(sql(`SELECT count(*) FROM public.affiliate_ledger l JOIN public.affiliate_commissions c ON c.id=l.commission_id
      WHERE c.payment_id='${order.id}' AND l.kind='manual_adjustment' AND l.amount_minor<0;`)).toBe('1');
  });

  it('made after the full refund stays', async () => {
    const of = await partner('referral'), stripe = fakeStripe(), order = sale(of);
    stripe.pay(order.pi);
    sync(order.id);
    await refund(stripe, order.pi, 10000);
    sync(order.id);
    adjust(order.id, 500, false);
    sql(`UPDATE public.affiliate_work SET requested_generation=requested_generation+1,status='pending' WHERE payment_id='${order.id}';`);
    sync(order.id);
    expect(owed(order.id)).toBe(500);
  });
});
