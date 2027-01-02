import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { ProductCreateDTO } from '@/lib/api/dto/product';
import { getEffectiveUnitPrice } from '@/lib/services/omnibus';
import opened from '../../fixtures/stripe/charge_dispute_created_needs_response.json';
import won from '../../fixtures/stripe/charge_dispute_closed_won.json';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const [buyer, other, product, bundle, access, order, renewal] = Array.from({ length: 7 }, () => crypto.randomUUID());
const slug = 'renew-' + product;
const sql = (body: string) => execFileSync('docker',
  ['exec', '-i', getTestDatabaseContainer(), 'psql', '-XqAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
    input: `begin; set local request.jwt.claims='{"role":"service_role"}';
      insert into auth.users(id,email,email_confirmed_at) values
        ('${buyer}','${buyer}@example.com',now()), ('${other}','${other}@example.com',now());
      insert into public.products(id,slug,name,price,currency,auto_grant_duration_days,allow_repeat_purchase,renewal_enabled)
        values ('${product}','${slug}','Recording',79,'PLN',30,true,true);
      ${body} rollback;`, encoding: 'utf8', stdio: 'pipe',
  }).trim();
const update = (fields: string) => `update public.products set ${fields} where id='${product}';`;
const grant = (source = 'manual', end = 'now()', age = 30) => `
  insert into public.user_product_access(id,user_id,product_id,grant_source,access_granted_at,access_expires_at)
  values ('${access}','${buyer}','${product}','${source}',now()-interval '${age} days',${end});`;
const quote = (user = buyer) => `set local role service_role;
  select public.access_renewal_offer('${user}','${product}'); reset role;`;
function decisions(body: string) {
  return sql(body).split('\n').map(line => JSON.parse(line));
}
const offer = { access_id: access, access_version: 1, currency: 'PLN', unit_price: 79, duration_days: 30 };

it.each(['manual', 'free'])('offers at the exact end of a %s grant, including after sale only when enabled', source => {
  expect(decisions(grant(source) + quote() + update('price=0, renewal_price=49, available_until=now()') + quote()
    + update('renewal_after_sale=true') + quote() + update('renewal_duration_days=14') + quote()))
    .toEqual([offer, { reason: 'sale_ended' }, { ...offer, unit_price: 49 }, { ...offer, unit_price: 49, duration_days: 14 }]);
});

it('requires the current account and its own non-revoked grant', () => {
  expect(decisions(grant() + quote(other) + `do $$ begin perform public.mutate_access('revoke','${buyer}','${product}',null,'{}','{"type":"user","id":"${other}"}'); end $$;` + quote()))
    .toEqual([{ reason: 'no_access' }, { reason: 'no_access' }]);
});

it.each(["now()+interval '1 second'", 'null'])('does not renew active access ending at %s', end => {
  expect(decisions(grant('manual', end) + quote())).toEqual([{ reason: 'active' }]);
});

it('requires a positive grant period', () => {
  expect(decisions(grant('manual', "now()-interval '30 days'") + quote())).toEqual([{ reason: 'no_source' }]);
});

it('recognizes an imported grant, but not a row with no source', () => {
  expect(decisions(grant('unknown') + quote() + `delete from public.user_product_access where id='${access}';
    do $$ begin perform public.import_access_row('${buyer}','${product}',now()-interval '60 days',now()-interval '30 days',true); end $$;`
    + quote())).toMatchObject([{ reason: 'no_source' }, { unit_price: 79 }]);
});

it('respects disabled, inactive, archived and future products even with the end-date exception', () => {
  expect(decisions(grant() + update('renewal_after_sale=true,renewal_enabled=false') + quote()
    + update('renewal_enabled=true,is_active=false') + quote() + update('archived_at=now()') + quote()
    + update("archived_at=null,is_active=true,available_from=now()+interval '1 day'") + quote()))
    .toEqual(['disabled','unavailable','unavailable','unavailable'].map(reason => ({ reason })));
});

it('inherits the checkout price during a sale and after it ends or sells out', () => {
  const sale = { price: 79, sale_price: 55, sale_quantity_limit: 1 };
  const rows = decisions(grant() + update('sale_price=55,sale_quantity_limit=1') + quote()
    + update('sale_quantity_sold=1') + quote() + update('sale_quantity_sold=0,sale_price_until=now()') + quote());
  expect(rows.map(row => row.unit_price)).toEqual([sale, { ...sale, sale_quantity_sold: 1 },
    { ...sale, sale_price_until: '2020-01-01T00:00:00Z' }].map(getEffectiveUnitPrice));
});

function purchase(id: string, parent = product, from = 60, until = 30) {
  return `insert into public.payment_transactions(id,user_id,product_id,customer_email,session_id,amount,currency,status,access_terms)
    values ('${id}','${buyer}','${parent}','${buyer}@example.com','cs_${id.replaceAll('-', '')}',7900,'PLN','completed',
      jsonb_build_object('${buyer}:${product}', public.access_order_term(now()-interval '${from} days',
        now()-interval '${until} days',1,now()-interval '${until} days','${access}')));`;
}
function refund(id: string) {
  return `update public.payment_transactions set status='refunded',refunded_amount=7900 where id='${id}';
    do $$ begin perform public.revoke_order_product_access('${id}','${buyer}','${product}'); end $$;`;
}

it('does not renew a standing order before its own period ends', () => {
  expect(decisions(grant('purchase') + purchase(order, product, 29, -1) + quote())).toEqual([{ reason: 'active' }]);
});

it('accepts a component term on this grant only', () => {
  expect(decisions(`insert into public.products(id,name,slug,is_bundle) values ('${bundle}','Bundle','${bundle}',true);
    insert into public.bundle_items(bundle_product_id,component_product_id) values ('${bundle}','${product}');`
    + grant('bundle') + purchase(order, bundle) + quote() + `delete from public.user_product_access where id='${access}';`
    + grant('bundle').replace(access, crypto.randomUUID()) + quote())).toEqual([offer, { reason: 'no_source' }]);
});

it('retains the earlier expired period after a full renewal refund, then excludes a fully refunded source', () => {
  const partial = `update public.payment_transactions set status='partially_refunded',refunded_amount=100 where id='${order}';`;
  expect(decisions(grant('purchase', "now()+interval '14 days'", 16) + purchase(order) + purchase(renewal, product, 16, -14)
    + quote() + refund(renewal) + quote() + partial + quote() + refund(order) + quote()))
    .toMatchObject([{ reason: 'active' }, { unit_price: 79 }, { unit_price: 79 }, { reason: 'no_access' }]);
});

it('blocks an open dispute on this access even when another period stands and restores the offer on a win', () => {
  const apply = (event: typeof opened | typeof won, closed: boolean) => {
    const d = event.data.object;
    return `do $$ begin perform public.apply_payment_dispute('${order}','du_${order}','${d.status}',${closed},
      '${d.reason}',${d.amount},'${d.currency}',to_timestamp(${d.created})); end $$;`;
  };
  expect(decisions(grant('manual') + purchase(order, product, 90, 60) + apply(opened, false) + quote() + apply(won, true) + quote()))
    .toMatchObject([{ reason: 'disputed' }, { unit_price: 79 }]);
});

it('requires a product version in the audited write even without the API validator', () => {
  expect(() => sql(`insert into public.admin_users(user_id) values ('${other}');
    select public.mutate_product_with_audit('UPDATE','{"renewal_enabled":false}','${product}','${other}');`))
    .toThrow(/version_required/);
});

it.each(['anon', 'authenticated'])('refuses %s execution', role => {
  expect(() => sql(`set local role ${role}; select public.access_renewal_offer('${buyer}','${product}');`))
    .toThrow(/permission denied for function access_renewal_offer/);
});

const quantity = { id: 'quantity', min: 1, max: 1, mode: 'checkout' };
const profile = (...modules: object[]) => ({ v: 1, modules });
it.each([
  { product_type: 'subscription' }, { is_bundle: true }, { event_mode: true }, { allow_custom_price: true },
  { checkout_template: 'tip-jar' }, { checkout_profile: profile({ ...quantity, max: 2 }) },
  { checkout_profile: profile(quantity, { id: 'participants', required: false, prefill_from_buyer: false }) },
  { renewal_duration_days: 0 }, { renewal_duration_days: 3651 }, { auto_grant_duration_days: null },
  { renewal_price: 1.99 }, { renewal_price: 100000000 }, { renewal_price: 49.001 },
  { currency: 'JPY', renewal_price: 50.5 }, { price: 0 }, { sale_price: 1 },
])('rejects incompatible settings %j on creation and database updates', edit => {
  const input = { name: slug, slug, price: 79, currency: 'PLN', renewal_enabled: true, auto_grant_duration_days: 30, ...edit };
  expect.soft(ProductCreateDTO.safeParse(input).success).toBe(false);
  const fields = Object.entries(edit).map(([k, v]) => `${k}=${v === null ? 'null' : "'" + (typeof v === 'object' ? JSON.stringify(v) : v) + "'"}`);
  expect(() => sql(update(fields.join(',')))).toThrow(/renewal_/);
});

// A price below the minimum that the validator no longer lets in, as an older write could leave it.
const soldOutBelowMinimum = `alter table public.products disable trigger validate_product_renewal;
  ${update('sale_price=1.5,sale_quantity_limit=1,sale_quantity_sold=1')}
  alter table public.products enable trigger validate_product_renewal;`;

it('records a refund and returns the unit while the inherited sale price is not chargeable', () => {
  expect(decisions(grant('purchase') + purchase(order) + soldOutBelowMinimum
    + `insert into public.sale_unit_counts(transaction_id,product_id,units) values ('${order}','${product}',1);`
    + refund(order) + `select json_build_array(t.status, p.sale_quantity_sold)
      from public.payment_transactions t, public.products p where t.id='${order}' and p.id='${product}';`))
    .toEqual([['refunded', 0]]);
});

it('resets the sale counter with renewal enabled', () => {
  expect(decisions(soldOutBelowMinimum + `insert into public.admin_users(user_id) values ('${other}');
    set local role service_role; select public.reset_sale_quantity_sold('${product}','${other}'); reset role;`))
    .toEqual([1]);
});

it.each(['sale_quantity_limit=1,sale_quantity_sold=1', "sale_price_until=now()-interval '1 day'"])(
  'refuses an unchargeable inherited sale price after the sale is over (%s)', over => {
    expect(() => sql(update(over) + update('sale_price=1.5'))).toThrow(/renewal_price/);
  });

it('sends a free product still on sale to the free claim first', () => {
  expect(decisions(grant() + update("price=0,renewal_price=49,renewal_after_sale=true") + quote()
    + update("available_until=now()+interval '1 day'") + quote() + update("available_until=now()-interval '1 day'") + quote()))
    .toEqual([{ reason: 'free_available' }, { reason: 'free_available' }, { ...offer, unit_price: 49 }]);
});

// A real transfer order with access on placement; `lapse` then moves its period into the past.
const transferId = `(select id from public.payment_transactions where user_id='${buyer}' and payment_provider='bank_transfer')`;
const transfer = `update public.bank_transfer_config set bank_transfer_enabled=true, bank_account_holder='Example',
    bank_account_number='PL61109010140000071219812874', bank_transfer_grant_access_on_placement=true;
  insert into public.admin_users(user_id) values ('${other}');
  ${update(`checkout_profile='{"v":1,"modules":[{"id":"buyer","types":["person"],"bank_transfer_for":["person"]}]}'`)}
  do $$ begin perform public.bank_transfer_order(
    '{"product_id":"${product}","user_id":"${buyer}","customer_email":"${buyer}@example.com","amount":7900,"currency":"PLN","terms_required":false,"order_details":{"buyer":{"type":"person"}}}',
    '[{"product_id":"${product}","item_type":"main_product","quantity":1,"unit_price":79,"total_price":79,"discounted_total":79,"product_name":"Recording","currency":"PLN"}]'); end $$;`;
const lapse = `set local sellf.access_recompute='on';
  update public.user_product_access set access_granted_at=now()-interval '31 days', access_expires_at=now()-interval '1 day'
    where user_id='${buyer}' and product_id='${product}';
  set local sellf.access_recompute='';
  update public.payment_transactions set access_terms=jsonb_set(jsonb_set(access_terms,
    '{${buyer}:${product},grantedAt}',to_jsonb(now()-interval '31 days')),
    '{${buyer}:${product},expiresAt}',to_jsonb(now()-interval '1 day'))
    where id=${transferId};`;
const markPaid = `do $$ begin perform public.admin_bank_transfer_order(${transferId},'mark-paid',7900,now(),null,'${other}'); end $$;`;

it('waits for the money before a transfer period allows renewal', () => {
  expect(decisions(transfer + lapse + quote() + markPaid + quote()))
    .toMatchObject([{ reason: 'payment_pending' }, { unit_price: 79 }]);
});

it.each([
  ['paid', grant('purchase', "now()-interval '40 days'", 70) + purchase(order, product, 70, 40)],
  ['manual', grant('manual', "now()-interval '40 days'", 70)],
])('keeps the offer from an earlier %s period next to an unpaid transfer', (_, earlier) => {
  expect(decisions(earlier + transfer + lapse + quote())).toMatchObject([{ unit_price: 79 }]);
});

it.each(['null', "now()-interval '20 days'"])('reports a refunded current period with an earlier expired one as access.updated only (expiry notified at %s)', notified => {
  const events = `select coalesce(json_agg(json_build_array(event_type, payload->'access'->>'statusAfter') order by event_type),'[]')
    from public.business_events where product_id='${product}' and event_type like 'access.%'`;
  const mark = `create temp table seen on commit drop as select id from public.business_events;`;
  expect(decisions(grant('purchase', "now()+interval '14 days'", 16) + purchase(order) + purchase(renewal, product, 16, -14)
    + `update public.user_product_access set expiry_notified_at=${notified} where id='${access}';`
    + mark + refund(renewal) + `do $$ begin perform public.capture_expired_access(); end $$;`
    + events + ' and id not in (select id from seen);'))
    .toEqual([[['access.updated', 'expired']]]);
});
