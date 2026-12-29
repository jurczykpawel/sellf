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
