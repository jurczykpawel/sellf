/** Refunds retain only the current periods of the remaining sources. */
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import created from '../../fixtures/stripe/charge_dispute_created_needs_response.json';
import won from '../../fixtures/stripe/charge_dispute_closed_won.json';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { accessEntitledEndSource, olderData, olderWrite, upgrade } from '../../helpers/older-access-data';
const buyer = 'e2970000-0000-4000-a000-000000000001';
const product = 'e2970000-0000-4000-a000-000000000002';
const a = 'e2970000-0000-4000-a000-000000000003';
const b = 'e2970000-0000-4000-a000-000000000004';
const parent = 'e2970000-0000-4000-a000-000000000005';
const assertion = (predicate: string) => `DO $test$ BEGIN IF (${predicate}) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Remaining access period differs'; END IF; END $test$;`;
const apply = (event: typeof created | typeof won, closed: boolean) => { const d = event.data.object; return `SELECT public.apply_payment_dispute('${a}','${d.id}','${d.status}',${closed},'${d.reason}',${d.amount},'${d.currency}',to_timestamp(${d.created}));`; };
const access = `SELECT * FROM public.user_product_access WHERE user_id='${buyer}' AND product_id='${product}'`;
function order(id: string, age = 0, productId = product, extra = "'{}'") {
  return `INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status,created_at,metadata)
    VALUES('${id}','${productId}','${buyer}','periods@example.com','cs_${id.replaceAll('-', '')}',4000,'PLN','completed',now()-make_interval(days=>${age}),${extra});`;
}
const grant = (id: string, productId = product, override = 'NULL') => `SELECT public.grant_product_and_bundle_components('${buyer}','${productId}',${override},'${id}');`;
const refund = (id: string) => `UPDATE public.payment_transactions SET status='refunded',refunded_amount=4000 WHERE id='${id}';
  SELECT public.revoke_order_product_access('${id}','${buyer}','${product}');`;
// An order bought before 12.2, as the 12.0 backfill and the purchase code saved it: a term without 'own', which
// the 12.2 migration moves into the shape the rule reads.
const olderTerm = (id: string, start: string, end: string) => olderData(buyer, `UPDATE pg_temp.payment_transactions
  SET access_terms=jsonb_build_object('${buyer}:${product}',
  jsonb_build_object('grantedAt',${start},'expiresAt',${end},'grantVersion',1,'grantExpiresAt',${end})) WHERE id='${id}';`);
/** Order terms as 12.0/12.1 recorded them at purchase: no 'own' marker. */
const asBefore122Temp = `UPDATE pg_temp.payment_transactions SET access_terms=jsonb_set(access_terms,'{${buyer}:${product}}',(access_terms->'${buyer}:${product}')-'own')
  WHERE access_terms ? '${buyer}:${product}';`;
function run(body: string) {
  execFileSync('docker', ['exec','-i',getTestDatabaseContainer(),'psql','-X','-U','postgres','-v','ON_ERROR_STOP=1'], {
    input: `BEGIN; SET LOCAL request.jwt.claims='{"role":"service_role"}';
      INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${buyer}','periods@example.com',now());
      INSERT INTO public.products(id,name,slug,price,currency,auto_grant_duration_days,allow_repeat_purchase)
        VALUES('${product}','Timed course','period-course',40,'PLN',30,true),('${parent}','Other course','period-parent',40,'PLN',NULL,true);
      ${body} ROLLBACK;`, encoding: 'utf8', stdio: ['pipe','pipe','pipe'], maxBuffer: 256 * 1024 * 1024,
  });
}
it('removes access when the earlier purchase period has expired @J34', () => {
  expect(() => run(`${order(a,40)}
    INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,access_expires_at,access_duration_days) VALUES('${buyer}','${product}',now()-interval '40 days',now()-interval '10 days',30);
    ${order(b)}${grant(b)}${refund(b)}
    ${assertion(`NOT EXISTS(${access})`)}`)).not.toThrow();
});
it.each([a,b])('recalculates two thirty-day purchases after refunding %s @J34', id => {
  expect(() => run(`${order(a)}${grant(a)}${order(b)}${grant(b)}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '60 days')`)}
    ${refund(id)}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}
    ${refund(id)}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}`)).not.toThrow();
});
it.each([a,b])('uses each remaining purchase start after refunding %s @J34', id => {
  const days = id === a ? 30 : 20;
  expect(() => run(`${order(a,10)}
    INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,access_expires_at,access_duration_days) VALUES('${buyer}','${product}',now()-interval '10 days',now()+interval '20 days',30);
    ${olderTerm(a, "now()-interval '10 days'", "now()+interval '20 days'")}
    ${order(b)}${grant(b)}${refund(id)}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '${days} days')`)}`)).not.toThrow();
});
it('keeps saved duration when the product default changes @J34', () => {
  expect(() => run(`${order(a)}${grant(a)} UPDATE public.products SET auto_grant_duration_days=365 WHERE id='${product}';
    ${order(b)}${grant(b)}${refund(b)}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}`)).not.toThrow();
});
it.each([0,7,null])('respects the saved add-on duration %s @J34', duration => {
  const expected = duration === 0 ? 'access_expires_at IS NULL' : `access_expires_at=now()+interval '${duration ?? 30} days'`;
  expect(() => run(`${order(a,0,parent)}
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,unit_price,total_price,currency,access_duration_override)
      VALUES('${a}','${product}','order_bump',40,40,'PLN',${duration ?? 'NULL'});
    SELECT set_config('sellf.paid_order','${a}',true);
    SELECT public.grant_product_access_service_role('${buyer}','${product}',override_duration_days_param=>${duration ?? 'NULL'});
    SELECT set_config('sellf.paid_order','',true);
    ${order(b)}${grant(b)}${refund(b)}${assertion(`EXISTS(${access} AND ${expected})`)}`)).not.toThrow();
});
it('does not retain an expired legacy add-on with an explicit duration @J34', () => {
  expect(() => run(`${order(a,10,parent)}
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,unit_price,total_price,currency,access_duration_override)
      VALUES('${a}','${product}','order_bump',40,40,'PLN',7);
    ${order(b)}${grant(b)}${refund(b)}${assertion(`NOT EXISTS(${access})`)}`)).not.toThrow();
});
it('dates a legacy guest period from its claim @J34', () => {
  expect(() => run(`${order(a,100)}
    INSERT INTO public.guest_purchases(product_id,customer_email,session_id,transaction_id,transaction_amount,claimed_by_user_id,claimed_at)
      VALUES('${product}','periods@example.com','cs_${a.replaceAll('-', '')}','${a}',4000,'${buyer}',now()-interval '10 days');
    ${olderTerm(a, "now()-interval '10 days'", "now()+interval '20 days'")}
    ${order(b)}${grant(b)}${refund(b)}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '20 days')`)}`)).not.toThrow();
});
it('recalculates component access from the remaining bundle period @J34', () => {
  expect(() => run(`UPDATE public.products SET is_bundle=true WHERE id='${parent}';
    INSERT INTO public.bundle_items(bundle_product_id,component_product_id) VALUES('${parent}','${product}');
    ${order(a,0,parent)}${grant(a,parent)}${order(b)}${grant(b)}${refund(b)}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}`)).not.toThrow();
});
it.each(['active','canceled'])('retains the %s subscription period instead of the refunded extension @J34', status => {
  expect(() => run(`${order(b)}${grant(b)}
    INSERT INTO public.subscriptions(user_id,product_id,stripe_customer_id,stripe_subscription_id,status,current_period_end,paid_access_expires_at)
      VALUES('${buyer}','${product}','cus_period','sub_period','${status}',now()+interval '5 days',${status === 'canceled' ? "now()+interval '5 days'" : 'NULL'});
    ${status === 'active' ? `UPDATE public.user_product_access SET subscription_id=(SELECT id FROM public.subscriptions WHERE stripe_subscription_id='sub_period'),access_expires_at=NULL WHERE user_id='${buyer}' AND product_id='${product}';` : ''}
    ${refund(b)}${assertion(`EXISTS(${access} AND ${status === 'active' ? 'access_expires_at IS NULL' : "access_expires_at=now()+interval '5 days'"})`)}`)).not.toThrow();
});

it('keeps the suspended grant available for a later won outcome without the refunded extension @J34', () => {
  expect(() => run(`${order(a)}${grant(a)}${order(b)}${grant(b)}${apply(created,false)}${refund(b)}
    ${assertion(`NOT EXISTS(${access} AND (access_expires_at IS NULL OR access_expires_at>now()))`)}
    ${apply(won,true)}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}`)).not.toThrow();
});
it.each([5,-1])('does not extend a manually shortened deadline (%s days) during a refund @J34', days => {
  expect(() => run(`${order(a)}${grant(a)}${order(b)}${grant(b)}
    UPDATE public.user_product_access SET access_granted_at=now()-interval '40 days',access_expires_at=now()+make_interval(days=>${days}) WHERE user_id='${buyer}' AND product_id='${product}';
    ${refund(b)}${assertion(`EXISTS(${access} AND access_expires_at=now()+make_interval(days=>${days}))`)}`)).not.toThrow();
});
it('retains the longer term when one order contains the product as component and add-on @J34', () => {
  expect(() => run(`UPDATE public.products SET is_bundle=true WHERE id='${parent}';
    INSERT INTO public.bundle_items(bundle_product_id,component_product_id) VALUES('${parent}','${product}');
    ${order(a,0,parent)}
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,unit_price,total_price,currency,access_duration_override)
      VALUES('${a}','${product}','order_bump',40,40,'PLN',0);
    SELECT public._order_grant_and_record('${a}','${buyer}',NULL,'${buyer}',NULL,'none');
    ${order(b)}${grant(b)}${refund(b)}${assertion(`EXISTS(${access} AND access_expires_at IS NULL)`)}`)).not.toThrow();
});
it('retains a later manual bundle grant after the earlier bundle order was refunded @J34', () => {
  expect(() => run(`UPDATE public.products SET is_bundle=true WHERE id='${parent}';
    INSERT INTO public.bundle_items(bundle_product_id,component_product_id) VALUES('${parent}','${product}');
    ${order(a,0,parent)}${grant(a,parent)}
    UPDATE public.payment_transactions SET status='refunded',refunded_amount=4000 WHERE id='${a}';
    SELECT public.revoke_order_product_access('${a}','${buyer}','${parent}');
    SELECT public.revoke_order_bundle_components('${a}','${buyer}');
    SELECT public.grant_product_and_bundle_components('${buyer}','${parent}');
    ${order(b)}${grant(b)}${refund(b)}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}`)).not.toThrow();
});
it('records claimed add-ons against the claim when a prior fulfillment context exists @J34', () => {
  expect(() => run(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='${buyer}';
    ${order(a)} SELECT public._order_grant_and_record('${a}','${buyer}',NULL,'${buyer}',NULL,'none');
    ${order(b,0,parent)} UPDATE public.payment_transactions SET user_id=NULL WHERE id='${b}';
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,unit_price,total_price,currency,access_duration_override)
      VALUES('${b}','${product}','order_bump',40,40,'PLN',7);
    INSERT INTO public.guest_purchases(product_id,customer_email,session_id,transaction_id,transaction_amount)
      VALUES('${parent}','periods@example.com','cs_${b.replaceAll('-', '')}','${b}',4000);
    SELECT public.claim_guest_purchases_for_user('${buyer}');
    ${assertion(`(SELECT status='completed' FROM public.payment_transactions WHERE id='${b}')`)}
    ${assertion(`EXISTS(${access} AND transfer_transaction_id IS NULL)`)}
    ${assertion(`(SELECT access_terms ? '${buyer}:${product}' FROM public.payment_transactions WHERE id='${b}')`)}`)).not.toThrow();
});

it('retains the other purchase when refunding the disputed order itself @J34', () => {
  expect(() => run(`${order(a)}${grant(a)}${order(b)}${grant(b)}${apply(created,false)}${refund(a)}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}`)).not.toThrow();
});
it.each([10,120])('restores the won period on top of a remaining %s-day purchase after a refund @J34', days => {
  const third = 'e2970000-0000-4000-a000-000000000006';
  expect(() => run(`UPDATE public.products SET auto_grant_duration_days=90 WHERE id='${product}';
    ${order(a)}${grant(a)} UPDATE public.products SET auto_grant_duration_days=${days} WHERE id='${product}';
    ${order(b)}${grant(b)} UPDATE public.products SET auto_grant_duration_days=30 WHERE id='${product}';
    ${order(third)}${grant(third)}${apply(created,false)}${refund(third)}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '${days} days')`)}
    ${refund(third)}${apply(won,true)}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '${days + 90} days')`)}`)).not.toThrow();
});
it('keeps the disputed period after refunding a purchase made during the dispute @J34', () => {
  expect(() => run(`UPDATE public.products SET auto_grant_duration_days=90 WHERE id='${product}';
    ${order(a)}${grant(a)}${apply(created,false)}
    UPDATE public.products SET auto_grant_duration_days=30 WHERE id='${product}';
    ${order(b)}${grant(b)}${refund(b)}${apply(won,true)}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '90 days')`)}`)).not.toThrow();
});
it('respects a manual deadline applied after a refund during a dispute @J34', () => {
  const third = 'e2970000-0000-4000-a000-000000000006';
  expect(() => run(`UPDATE public.products SET auto_grant_duration_days=90 WHERE id='${product}';
    ${order(a)}${grant(a)}${order(b)}${grant(b)}${order(third)}${grant(third)}${apply(created,false)}${refund(third)}
    UPDATE public.user_product_access SET access_expires_at=now()+interval '5 days' WHERE user_id='${buyer}' AND product_id='${product}';
    ${apply(won,true)}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '5 days')`)}`)).not.toThrow();
});

it('respects a manual duration edit after a refund during a dispute @J34', () => {
  const third = 'e2970000-0000-4000-a000-000000000006';
  expect(() => run(`UPDATE public.products SET auto_grant_duration_days=90 WHERE id='${product}';
    ${order(a)}${grant(a)} UPDATE public.products SET auto_grant_duration_days=10 WHERE id='${product}';
    ${order(b)}${grant(b)}${order(third)}${grant(third)}${apply(created,false)}${refund(third)}
    UPDATE public.user_product_access SET access_duration_days=5 WHERE user_id='${buyer}' AND product_id='${product}';
    ${apply(won,true)}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '10 days' AND access_duration_days=5)`)}`)).not.toThrow();
});

const disputeOf = (order: string, id: string, status: 'needs_response' | 'won' | 'lost') =>
  `SELECT public.apply_payment_dispute('${order}','${id}','${status}',${status !== 'needs_response'},'fraudulent',4000,'pln',now());`;
it.each([[a, b], [b, a]])('two won disputes of two thirty-day purchases give back both periods (won %s first) @J34', (first, second) => {
  const ids: Record<string, string> = { [a]: 'dp_periods_a', [b]: 'dp_periods_b' };
  expect(() => run(`${order(a)}${grant(a)}${order(b)}${grant(b)}
    ${disputeOf(a, ids[a], 'needs_response')}${disputeOf(b, ids[b], 'needs_response')}
    ${assertion(`EXISTS(${access} AND access_expires_at<=clock_timestamp())`)}
    ${disputeOf(first, ids[first], 'won')}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}
    ${disputeOf(second, ids[second], 'won')}${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '60 days')`)}`)).not.toThrow();
});
it.each([[a, b], [b, a]])('a won and a lost dispute of two purchases give back one period (won %s) @J34', (winner, loser) => {
  const ids: Record<string, string> = { [a]: 'dp_periods_a', [b]: 'dp_periods_b' };
  expect(() => run(`${order(a)}${grant(a)}${order(b)}${grant(b)}
    ${disputeOf(a, ids[a], 'needs_response')}${disputeOf(b, ids[b], 'needs_response')}
    ${disputeOf(loser, ids[loser], 'lost')}${disputeOf(winner, ids[winner], 'won')}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`)}`)).not.toThrow();
});

// W425: a refund or a dispute of one of several stacked purchases takes away only that purchase's period.
const c = 'e2970000-0000-4000-a000-000000000007';
const three = `${order(a)}${grant(a)}${order(b)}${grant(b)}${order(c)}${grant(c)}`;
const disputeIds: Record<string, string> = { [a]: 'dp_stack_a', [b]: 'dp_stack_b', [c]: 'dp_stack_c' };
const expiresIn = (days: number | null) => assertion(`EXISTS(${access} AND ${days === null ? 'access_expires_at IS NULL' : `access_expires_at=now()+interval '${days} days'`})`);
it.each([a, b, c])('a full refund of one of three thirty-day purchases (%s) leaves the other two periods @J34', id => {
  expect(() => run(`${three}${expiresIn(90)}${refund(id)}${expiresIn(60)}${refund(id)}${expiresIn(60)}`)).not.toThrow();
});
it.each([a, b, c])('an open and then lost dispute of one of three purchases (%s) leaves the other two periods @J34', id => {
  expect(() => run(`${three}${disputeOf(id, disputeIds[id], 'needs_response')}${expiresIn(60)}
    ${disputeOf(id, disputeIds[id], 'lost')}${expiresIn(60)}`)).not.toThrow();
});
it.each([a, b, c])('a won dispute of one of three purchases (%s) gives back all three periods @J34', id => {
  expect(() => run(`${three}${disputeOf(id, disputeIds[id], 'needs_response')}${expiresIn(60)}
    ${disputeOf(id, disputeIds[id], 'won')}${expiresIn(90)}`)).not.toThrow();
});
it.each([[a, b], [b, c], [c, a]])('a refund of %s while %s is disputed leaves the third period, and the won dispute adds its own back @J34', (refunded, disputed) => {
  expect(() => run(`${three}${disputeOf(disputed, disputeIds[disputed], 'needs_response')}${refund(refunded)}${expiresIn(30)}
    ${disputeOf(disputed, disputeIds[disputed], 'won')}${expiresIn(60)}`)).not.toThrow();
});
it.each([a, b])('a refund then a won dispute of %s and another purchase sum the standing periods @J34', id => {
  const other = id === a ? b : a;
  expect(() => run(`${three}${refund(id)}${expiresIn(60)}${disputeOf(other, disputeIds[other], 'needs_response')}${expiresIn(30)}
    ${disputeOf(other, disputeIds[other], 'won')}${expiresIn(60)}`)).not.toThrow();
});
it('does not take away a period that ended before a fresh purchase started a new term @J34', () => {
  expect(() => run(`${order(a,40)}
    INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,access_expires_at,access_duration_days) VALUES('${buyer}','${product}',now()-interval '40 days',now()-interval '10 days',30);
    ${order(b)}${grant(b)}${order(c)}${grant(c)}${refund(a)}${expiresIn(60)}`)).not.toThrow();
});
const permanentB = `${order(a)}${grant(a)}${order(b)}${grant(b, product, '0')}${order(c)}${grant(c)}`;
it.each([a, c])('a permanent purchase among three keeps the access permanent after refunding %s @J34', id => {
  expect(() => run(`${permanentB}${expiresIn(null)}${refund(id)}${expiresIn(null)}`)).not.toThrow();
});
it('refunding the permanent purchase among three leaves the sum of the other two periods @J34', () => {
  expect(() => run(`${permanentB}${refund(b)}${expiresIn(60)}`)).not.toThrow();
});
it('a won dispute of the permanent purchase among three makes the access permanent again @J34', () => {
  expect(() => run(`${permanentB}${disputeOf(b, disputeIds[b], 'needs_response')}${expiresIn(60)}
    ${disputeOf(b, disputeIds[b], 'won')}${expiresIn(null)}`)).not.toThrow();
});
it.each(['anon', 'authenticated', 'service_role'])('%s cannot call the access end helpers directly @J34', role => {
  for (const call of [`public.access_entitled_end('${buyer}','${product}',NULL)`, `public.standing_access_orders('${buyer}','${product}',NULL)`]) {
    expect(() => run(`SET LOCAL ROLE ${role}; SELECT * FROM ${call};`)).toThrow(/permission denied for function (access_entitled_end|standing_access_orders)/);
  }
});
it.each(['anon', 'authenticated'])('%s cannot recompute an access @J34', role => {
  expect(() => run(`SET LOCAL ROLE ${role}; SELECT * FROM public.recompute_product_access('${buyer}','${product}');`))
    .toThrow(/permission denied for function recompute_product_access/);
});
it('recomputing an access requires the service role claim (42501) @J34', () => {
  expect(() => run(`SET LOCAL request.jwt.claims='{"role":"authenticated"}'; SET LOCAL ROLE service_role; SELECT * FROM public.recompute_product_access('${buyer}','${product}');`))
    .toThrow(/Service role required/);
});

// W425b: every order of disputes, a refund and their outcomes ends where counting the standing purchases from zero does.
type StackEvent = 'disputeA' | 'disputeB' | 'refundC' | 'resolveA' | 'resolveB';
function stackEventOrders(events: StackEvent[] = ['disputeA', 'disputeB', 'refundC', 'resolveA', 'resolveB']): StackEvent[][] {
  if (events.length === 0) return [[]];
  return events.flatMap(next => (next === 'resolveA' && events.includes('disputeA')) || (next === 'resolveB' && events.includes('disputeB'))
    ? [] : stackEventOrders(events.filter(e => e !== next)).map(rest => [next, ...rest]));
}
const outcomes = [['won', 'won'], ['won', 'lost'], ['lost', 'won'], ['lost', 'lost']] as const;
function stackPermutations(setup: string, outcomeA: 'won' | 'lost', outcomeB: 'won' | 'lost', expected: string) {
  const sql: Record<StackEvent, string> = {
    disputeA: disputeOf(a, disputeIds[a], 'needs_response'), disputeB: disputeOf(b, disputeIds[b], 'needs_response'),
    refundC: refund(c), resolveA: disputeOf(a, disputeIds[a], outcomeA), resolveB: disputeOf(b, disputeIds[b], outcomeB),
  };
  return `${setup} SAVEPOINT stack; ${stackEventOrders().map(events => `${events.map(e => sql[e]).join('')}
    DO $test$ BEGIN IF NOT (${expected}) THEN RAISE EXCEPTION 'Order % ends elsewhere', '${events.join(' > ')}'; END IF; END $test$;
    ROLLBACK TO SAVEPOINT stack;`).join('\n')}`;
}
const endsIn = (days: number | null) => days === 0
  ? `NOT EXISTS(${access} AND (access_expires_at IS NULL OR access_expires_at>now()))`
  : `EXISTS(${access} AND ${days === null ? 'access_expires_at IS NULL' : `access_expires_at=now()+interval '${days} days'`})`;
it('covers all thirty orders of two disputes and a refund @J34', () => {
  expect(stackEventOrders()).toHaveLength(30);
});
it.each(outcomes)('disputes of A (%s) and B (%s) with C refunded in any order keep the standing periods @J34', (outcomeA, outcomeB) => {
  const days = 30 * [outcomeA, outcomeB].filter(o => o === 'won').length;
  expect(() => run(stackPermutations(three, outcomeA, outcomeB, endsIn(days)))).not.toThrow();
});
it.each(outcomes)('a permanent B among them: A %s, B %s, C refunded in any order @J34', (outcomeA, outcomeB) => {
  const days = outcomeB === 'won' ? null : outcomeA === 'won' ? 30 : 0;
  expect(() => run(stackPermutations(permanentB, outcomeA, outcomeB, endsIn(days)))).not.toThrow();
});
it('refunding a disputed purchase leaves the other won dispute both standing periods @J34', () => {
  expect(() => run(`${three}${disputeOf(a, disputeIds[a], 'needs_response')}${disputeOf(b, disputeIds[b], 'needs_response')}
    ${refund(a)}${expiresIn(30)}${disputeOf(b, disputeIds[b], 'won')}${expiresIn(60)}`)).not.toThrow();
});

// W425b: an administrator grant before the purchases is a period of the chain like an order.
const manualThenThree = `INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,access_expires_at,access_duration_days,grant_source)
  VALUES('${buyer}','${product}',now(),now()+interval '30 days',30,'manual');${three}`;
it.each([a, b, c])('a manual 30-day grant and three purchases keep 90 days after refunding %s @J34', id => {
  expect(() => run(`${manualThenThree}${expiresIn(120)}${refund(id)}${expiresIn(90)}${refund(id)}${expiresIn(90)}`)).not.toThrow();
});
it('a manual grant, a dispute and a refund of the purchases restore the manual period with the won one @J34', () => {
  expect(() => run(`${manualThenThree}${disputeOf(a, disputeIds[a], 'needs_response')}${expiresIn(90)}${refund(b)}${expiresIn(60)}
    ${disputeOf(a, disputeIds[a], 'won')}${expiresIn(90)}`)).not.toThrow();
});
it('a manual deadline set after the purchases is not extended by a refund @J34', () => {
  expect(() => run(`${three} SELECT set_config('sellf.grant_source','manual',true);
    UPDATE public.user_product_access SET access_expires_at=now()+interval '100 days' WHERE user_id='${buyer}' AND product_id='${product}';
    SELECT set_config('sellf.grant_source','',true);${refund(a)}${expiresIn(100)}`)).not.toThrow();
});
it('a manual deadline set after the purchases is not extended by a refund during a dispute @J34', () => {
  expect(() => run(`${three} SELECT set_config('sellf.grant_source','manual',true);
    UPDATE public.user_product_access SET access_expires_at=now()+interval '100 days' WHERE user_id='${buyer}' AND product_id='${product}';
    SELECT set_config('sellf.grant_source','',true);${disputeOf(a, disputeIds[a], 'needs_response')}${expiresIn(100)}
    ${refund(b)}${expiresIn(100)}`)).not.toThrow();
});

// W425c: the access end is computed from the state the events leave, whatever their order. Each case lists
// the events; a dispute's outcome follows its opening. Expected: counting the standing purchases from zero.
type Outcome = 'won' | 'lost';
const ord = (k: string) => `e2970000-0000-4000-a000-0000000002${'ABCD'.indexOf(k)}0`;
const buyAs = (k: string, override = 'NULL') => `${order(ord(k))}${grant(ord(k), product, override)}`;
const refundOf = (k: string) => refund(ord(k));
const disputeEvent = (k: string, status: Outcome | 'needs_response') => disputeOf(ord(k), `dp_state_${k}`, status);
function eventOrders(events: string[]): string[][] {
  if (events.length === 0) return [[]];
  return events.flatMap(next => next.startsWith('x') && events.includes(`d${next[1]}`)
    ? [] : eventOrders(events.filter(e => e !== next)).map(rest => [next, ...rest]));
}
function everyOrder(setup: string, events: string[], outcome: Record<string, Outcome>, expected: string) {
  const sql = (e: string) => e[0] === 'd' ? disputeEvent(e[1], 'needs_response') : e[0] === 'x' ? disputeEvent(e[1], outcome[e[1]]) : refundOf(e[1]);
  return `${setup} SAVEPOINT state; ${eventOrders(events).map(events => `${events.map(sql).join('')}
    DO $test$ BEGIN IF NOT (${expected}) THEN RAISE EXCEPTION 'Order % ends elsewhere', '${events.join(' ')}'; END IF; END $test$;
    ROLLBACK TO SAVEPOINT state;`).join('\n')}`;
}
const outcomesOf = (keys: string) => [...keys].reduce<Record<string, Outcome>[]>((all, k) =>
  all.flatMap(o => (['won', 'lost'] as const).map(r => ({ ...o, [k]: r }))), [{}]);
const wonCount = (o: Record<string, Outcome>) => Object.values(o).filter(r => r === 'won').length;
it('S5/S6: purchases made during a dispute and a refund of one of them follow the disputed period @J34', () => {
  for (const [outcome, days] of [['won', 90], ['lost', 60]] as const) {
    expect(() => run(`${buyAs('A')}${disputeEvent('A', 'needs_response')}${buyAs('B')}${buyAs('C')}${buyAs('D')}${refundOf('B')}
      ${expiresIn(60)}${disputeEvent('A', outcome)}${expiresIn(days)}`)).not.toThrow();
  }
});
it('S7: a permanent purchase made during a dispute keeps the access permanent after a refund @J34', () => {
  for (const outcome of ['won', 'lost'] as const) {
    expect(() => run(`${buyAs('A')}${disputeEvent('A', 'needs_response')}${buyAs('B', '0')}${buyAs('C')}${refundOf('C')}
      ${disputeEvent('A', outcome)}${expiresIn(null)}`)).not.toThrow();
  }
});
it.each(outcomesOf('ABC'))('P3f: three disputed of four purchases %o, in every order of events, keep the standing periods @J34', outcome => {
  expect(eventOrders(['dA', 'xA', 'dB', 'xB', 'dC', 'xC'])).toHaveLength(90);
  expect(() => run(everyOrder(`${buyAs('A')}${buyAs('B')}${buyAs('C')}${buyAs('D')}`, ['dA', 'xA', 'dB', 'xB', 'dC', 'xC'], outcome,
    endsIn(30 * (1 + wonCount(outcome)))))).not.toThrow();
});
it.each(outcomesOf('AB'))('P2: a disputed permanent A and a disputed B with C standing %o @J34', outcome => {
  expect(() => run(everyOrder(`${buyAs('A', '0')}${buyAs('B')}${buyAs('C')}`, ['dA', 'xA', 'dB', 'xB'], outcome,
    endsIn(outcome.A === 'won' ? null : 30 * (1 + (outcome.B === 'won' ? 1 : 0)))))).not.toThrow();
});
// Rows from before 12.2 carry no markers; the 12.2 migration makes every old term the order's own period, as
// saved. The 12.0 backfill saved the whole known deadline (60 days) on each of two old orders, so each counts
// 60 days now (the owner chose the simplest migration over keeping such old repeat purchases exact).
const legacyOrder = (k: string) => `INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status,created_at,paid_at,metadata)
  VALUES('${ord(k)}','${product}','${buyer}','periods@example.com','cs_legacy_${k}',4000,'PLN','completed',now(),now(),'{}');`;
const legacyTerm = (k: string) => `UPDATE pg_temp.payment_transactions SET access_terms=jsonb_build_object('${buyer}:${product}',
  jsonb_build_object('grantedAt',now(),'expiresAt',now()+interval '60 days','grantVersion',1,'grantExpiresAt',now()+interval '60 days')) WHERE id='${ord(k)}';`;
const legacyAccess = `INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,access_expires_at,access_duration_days)
  VALUES('${buyer}','${product}',now(),now()+interval '60 days',30);${legacyOrder('A')}${legacyOrder('B')}${olderData(buyer, legacyTerm('A') + legacyTerm('B'))}`;
it.each(outcomesOf('AB'))('legacy: two old orders of 60 days each and a new 30-day purchase C refunded, disputes %o @J34', outcome => {
  expect(() => run(everyOrder(`${legacyAccess}${buyAs('C')}`, ['dA', 'xA', 'dB', 'xB', 'rC'], outcome, endsIn(60 * wonCount(outcome))))).not.toThrow();
});
it('legacy: two old orders count 60 days each (120), and a new purchase disputed and won follows them @J34', () => {
  expect(() => run(`${legacyAccess}${buyAs('C')}${expiresIn(90)}${disputeEvent('C', 'needs_response')}${expiresIn(120)}
    ${disputeEvent('C', 'won')}${expiresIn(150)}`)).not.toThrow();
});
it('the database takes the dates the constructors write, with and without an end @J34', () => {
  expect(() => run(`SET LOCAL sellf.access_recompute = 'on'; ${order(a)}
    UPDATE public.payment_transactions SET access_terms=jsonb_build_object('${buyer}:${product}',public.access_order_term(now(),NULL,1,NULL),
      '${buyer}:${parent}',public.access_order_term(now(),now()+interval '30 days',2,now()+interval '60 days')) WHERE id='${a}';
    INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,independent_access)
      VALUES('${buyer}','${product}',now(),public.access_independent_grant('set',now(),NULL,1)),
        ('${buyer}','${parent}',now(),public.access_independent_grant('add',now(),now()+interval '30 days',1));`)).not.toThrow();
});
// W425d: a refund that Stripe fails gives the order back through the recomputation, with its saved term.
const failedRefund = (k: string) => `UPDATE public.payment_transactions SET status='refunded',refunded_amount=4000,refund_id='re_${k}',refund_status='succeeded' WHERE id='${ord(k)}';
  SELECT public.observe_payment_refund('${ord(k)}','re_${k}',4000,'PLN','succeeded'); SELECT public.revoke_order_product_access('${ord(k)}','${buyer}','${product}');
  SELECT public.observe_payment_refund('${ord(k)}','re_${k}',4000,'PLN','failed');
  UPDATE public.payment_transactions SET status='completed',refunded_amount=0,refund_status='failed' WHERE id='${ord(k)}';
  SELECT public.restore_order_after_failed_refund('${ord(k)}');`;
// An independent grant saved by 12.0/12.1 (an end and a start, no kind) is an administrator's deadline after the
// upgrade (owner's decision, W425f/W425g): orders granted before it are part of it, every order granted after it
// adds its period, also one bought on 12.1 before the upgrade. The migration reads which orders came before it
// from the audit record of the write that made it (olderWrite records it as 12.0/12.1 did).
const olderGrantTemp = (end: string) => `UPDATE pg_temp.user_product_access
  SET independent_access=jsonb_build_object('expiresAt',${end},'grantedAt',access_granted_at) WHERE product_id='${product}';`;
const shortenTo = (days: number) => `SELECT set_config('sellf.access_recompute','on',true);
  UPDATE public.user_product_access SET access_expires_at=now()+make_interval(days=>${days}) WHERE user_id='${buyer}' AND product_id='${product}';
  SELECT set_config('sellf.access_recompute','',true);`;
const grantVersionOf = (k: string) => `(SELECT (access_terms->'${buyer}:${product}'->>'grantVersion')::int FROM public.payment_transactions WHERE id='${ord(k)}')`;
const setBetween = (before: string, after: string) => assertion(`EXISTS(${access} AND independent_access->>'kind'='set'
  AND (independent_access->>'version')::int >= ${grantVersionOf(before)} AND (independent_access->>'version')::int < ${grantVersionOf(after)})`);
it('legacy: a deadline shortened before 12.2 is not extended by a refund of an old order, a 12.1 order after it adds its period @J34', () => {
  // Two 12.1 purchases (60 days), the administrator shortened the access to 10 days, then C was bought on 12.1 (40).
  expect(() => run(`${buyAs('A')}${buyAs('B')}${shortenTo(10)}
    ${olderWrite(buyer, asBefore122Temp + olderGrantTemp("now()+interval '10 days'"))}${buyAs('C')}${expiresIn(40)}${upgrade(buyer)}
    ${setBetween('B', 'C')}${expiresIn(40)}
    ${refundOf('A')}${expiresIn(40)}${disputeEvent('B', 'needs_response')}${expiresIn(40)}${disputeEvent('B', 'lost')}${expiresIn(40)}
    ${refundOf('C')}${expiresIn(10)}${buyAs('D')}${expiresIn(40)}${refundOf('D')}${expiresIn(10)}`)).not.toThrow();
});
// 12.1: A bought, the access shortened to 10 days, C bought (40). V12, V13, V15 of W425r5.
it.each([
  ['a refund of A, bought before the deadline (V13)', `${refundOf('A')}`, 40],
  ['a new purchase D and its refund (V12)', `${buyAs('D')}${expiresIn(70)}${refundOf('D')}`, 40],
  ['a lost dispute of A (V15)', `${disputeEvent('A', 'needs_response')}${disputeEvent('A', 'lost')}`, 40],
  ['a refund of C, bought after the deadline (V11)', `${refundOf('C')}`, 10],
])('legacy: after a 12.1 deadline and a 12.1 purchase after it, %s @J34', (_name, events, days) => {
  expect(() => run(`${buyAs('A')}${shortenTo(10)}${olderWrite(buyer, asBefore122Temp + olderGrantTemp("now()+interval '10 days'"))}
    ${buyAs('C')}${upgrade(buyer)}${setBetween('A', 'C')}${expiresIn(40)}${events}${expiresIn(days)}`)).not.toThrow();
});
// 12.1: an administrator granted 30 days, then A was bought (60). V9, V14, V16 of W425r5 (V16 = 12.1 behaviour).
const grantThenA = `INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,access_expires_at,grant_source)
  VALUES('${buyer}','${product}',now(),now()+interval '30 days','manual');
  ${olderWrite(buyer, olderGrantTemp("now()+interval '30 days'"))}${buyAs('A')}${upgrade(buyer)}`;
it.each([
  ['a purchase B and its refund (V9)', `${buyAs('B')}${expiresIn(90)}${refundOf('B')}`, 60],
  ['a won dispute of A (V16)', `${disputeEvent('A', 'needs_response')}${expiresIn(30)}${disputeEvent('A', 'won')}`, 60],
  ['a lost dispute of A', `${disputeEvent('A', 'needs_response')}${disputeEvent('A', 'lost')}`, 30],
  ['a purchase B and a lost dispute of B (V10)', `${buyAs('B')}${disputeEvent('B', 'needs_response')}${disputeEvent('B', 'lost')}`, 60],
  ['a purchase B and its failed refund (V14)', `${buyAs('B')}${failedRefund('B')}`, 90],
  ['a refund of A', `${refundOf('A')}`, 30],
])('legacy: a 12.1 grant and a 12.1 purchase after it, then %s @J34', (_name, events, days) => {
  expect(() => run(`${grantThenA}${assertion(`EXISTS(${access} AND independent_access->>'kind'='set'
    AND (independent_access->>'version')::int < ${grantVersionOf('A')})`)}${expiresIn(60)}${events}${expiresIn(days)}`)).not.toThrow();
});
it('legacy: a 12.1 deadline the audit log no longer holds lets every order add its period (in the buyer\'s favour) @J34', () => {
  // A, then the deadline of 10 days; its audit record is gone (retention), so the time it was made is not known.
  expect(() => run(`${buyAs('A')}${shortenTo(10)}${olderWrite(buyer, asBefore122Temp + olderGrantTemp("now()+interval '10 days'"))}
    DELETE FROM public.audit_log WHERE table_name='user_product_access' AND new_values->>'user_id'='${buyer}';
    ${upgrade(buyer)}${assertion(`EXISTS(${access} AND independent_access->>'kind'='set' AND (independent_access->>'version')::int=0)`)}
    ${expiresIn(10)}${buyAs('B')}${refundOf('B')}${expiresIn(40)}`)).not.toThrow();
});
it('legacy: an independent grant without an end of 12.0/12.1 stays without an end through a later purchase and its refund @J34', () => {
  expect(() => run(`INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,access_expires_at)
    VALUES('${buyer}','${product}',now()-interval '1 year',NULL);${olderData(buyer, olderGrantTemp('NULL'))}
    ${buyAs('C')}${expiresIn(null)}${refundOf('C')}${expiresIn(null)}`)).not.toThrow();
});

// W425d/e: terms recorded at purchase in 12.0/12.1 carry no 'own' marker; the 12.2 migration marks every one.
const asBefore122 = olderData(buyer, asBefore122Temp);
const ownOf = (k: string) => `(SELECT access_terms->'${buyer}:${product}' ? 'own' FROM public.payment_transactions WHERE id='${ord(k)}')`;
it('upgrade: 12.1 purchase terms become own periods, so a refund after the upgrade keeps the others (U9) @J34', () => {
  expect(() => run(`${buyAs('A')}${buyAs('B')}${buyAs('C')}${asBefore122}
    ${assertion(`${ownOf('A')} AND ${ownOf('B')} AND ${ownOf('C')}`)}
    ${refundOf('C')}${expiresIn(60)}${refundOf('A')}${expiresIn(30)}`)).not.toThrow();
});
it('upgrade: a dispute open at the upgrade and won afterwards gives back both 12.1 periods (U2) @J34', () => {
  expect(() => run(`${buyAs('A')}${buyAs('B')}${disputeEvent('A', 'needs_response')}${asBefore122}
    ${disputeEvent('A', 'won')}${expiresIn(60)}`)).not.toThrow();
});
it('upgrade: a purchase made during a dispute on 12.1 counts after the upgrade (U8) @J34', () => {
  // One transaction has one now(): A is dated an hour earlier, as a purchase before the dispute would be.
  const earlier = `UPDATE public.payment_transactions SET access_terms=jsonb_build_object('${buyer}:${product}',access_terms->'${buyer}:${product}'
    ||jsonb_build_object('grantedAt',now()-interval '1 hour','expiresAt',now()+interval '30 days'-interval '1 hour','grantExpiresAt',now()+interval '30 days'-interval '1 hour')) WHERE id='${ord('A')}';`;
  expect(() => run(`${buyAs('A')}${earlier}${disputeEvent('A', 'needs_response')}${buyAs('B')}${asBefore122}
    ${assertion(`${ownOf('A')} AND ${ownOf('B')}`)}${disputeEvent('A', 'won')}
    ${assertion(`EXISTS(${access} AND access_expires_at=now()+interval '60 days'-interval '1 hour')`)}`)).not.toThrow();
});
it('upgrade: two backfilled 12.0 orders each count their saved period (120 days, not 60) @J34', () => {
  expect(() => run(`${legacyAccess}${assertion(`${ownOf('A')} AND ${ownOf('B')}`)}
    ${buyAs('C')}${expiresIn(90)}${refundOf('A')}${expiresIn(90)}${refundOf('C')}${expiresIn(60)}`)).not.toThrow();
});

// W425e: the rule reads one shape only; whatever the migration did not move into it is no source.
it('the access rule has no branch for data of an earlier release', () => {
  expect(accessEntitledEndSource).not.toMatch(/12\.2|backfill|older|before 12/i);
});
// W425f: the database refuses any other shape, so no write path can leave data the rule does not read.
it.each([
  ['an order term without the own marker', `${order(a)} UPDATE public.payment_transactions SET access_terms=jsonb_build_object('${buyer}:${product}',
    jsonb_build_object('grantedAt',now(),'expiresAt',NULL,'grantVersion',1,'grantExpiresAt',NULL)) WHERE id='${a}';`],
  ['an order term that is not an object', `${order(a)} UPDATE public.payment_transactions SET access_terms=jsonb_build_object('${buyer}:${product}',true) WHERE id='${a}';`],
  ['an independent grant without a kind', `INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,independent_access)
    VALUES('${buyer}','${product}',now(),jsonb_build_object('grantedAt',now(),'expiresAt',NULL));`],
  ['an independent grant of another kind', `INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,independent_access)
    VALUES('${buyer}','${product}',now(),jsonb_build_object('grantedAt',now(),'expiresAt',NULL,'kind','keep','version',1));`],
  // W425g: the dates are checked too, not only their JSON type.
  ['an order term whose start is not a date', `${order(a)} UPDATE public.payment_transactions SET access_terms=jsonb_build_object('${buyer}:${product}',
    jsonb_build_object('own',true,'grantedAt','not-a-date','expiresAt',NULL,'grantVersion',1,'grantExpiresAt',NULL)) WHERE id='${a}';`],
  ['an order term whose end is a number', `${order(a)} UPDATE public.payment_transactions SET access_terms=jsonb_build_object('${buyer}:${product}',
    jsonb_build_object('own',true,'grantedAt',now(),'expiresAt',5,'grantVersion',1,'grantExpiresAt',NULL)) WHERE id='${a}';`],
  ['an order term whose grant end is not a date', `${order(a)} UPDATE public.payment_transactions SET access_terms=jsonb_build_object('${buyer}:${product}',
    jsonb_build_object('own',true,'grantedAt',now(),'expiresAt',NULL,'grantVersion',1,'grantExpiresAt','garbage')) WHERE id='${a}';`],
  ['an independent grant whose end is not a date', `INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,independent_access)
    VALUES('${buyer}','${product}',now(),jsonb_build_object('grantedAt',now(),'expiresAt','garbage','kind','set','version',1));`],
  ['an independent grant whose start is not a date', `INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,independent_access)
    VALUES('${buyer}','${product}',now(),jsonb_build_object('grantedAt','2026-13-45T00:00:00+00:00','expiresAt',NULL,'kind','add','version',1));`],
])('the database refuses %s (23514) @J34', (_name, write) => {
  expect(() => run(`SET LOCAL sellf.access_recompute = 'on'; ${write}`)).toThrow(/violates check constraint "(payment_transactions_access_terms_shape|user_product_access_independent_access_shape)"/);
});

const manualSet = (days: number) => `SELECT set_config('sellf.grant_source','manual',true);
  UPDATE public.user_product_access SET access_expires_at=now()+make_interval(days=>${days}) WHERE user_id='${buyer}' AND product_id='${product}';
  SELECT set_config('sellf.grant_source','',true);`;
it('a failed refund of one of two purchases gives back the sum (M5) @J34', () => {
  expect(() => run(`${buyAs('A')}${buyAs('B')}${failedRefund('A')}${expiresIn(60)}
    ${assertion(`(SELECT (access_terms->'${buyer}:${product}'->>'grantVersion')::integer=1 FROM public.payment_transactions WHERE id='${ord('A')}')`)}`)).not.toThrow();
});
it('a failed refund of an order an administrator deadline covers keeps it covered (M5c) @J34', () => {
  expect(() => run(`${buyAs('A')}${manualSet(100)}${buyAs('B')}${expiresIn(130)}${failedRefund('A')}${expiresIn(130)}
    ${refundOf('B')}${expiresIn(100)}`)).not.toThrow();
});
