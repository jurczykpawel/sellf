import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const main = crypto.randomUUID();
const extra = crypto.randomUUID();
const actor = crypto.randomUUID();
const code = 'txcd_20060158';
const enable = 'UPDATE public.shop_config SET managed_payments_enabled=true;';
const switchMode = (id: string) => `UPDATE public.products SET sales_mode='managed',stripe_tax_code='${code}' WHERE id='${id}';`;
const bump = `INSERT INTO public.order_bumps(main_product_id,bump_product_id,bump_title) VALUES ('${main}','${extra}','Extra');`;
const login = (admin: boolean) => `
  INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ('${actor}','${actor}@example.com',now());
  ${admin ? `INSERT INTO public.admin_users(user_id) VALUES('${actor}') ON CONFLICT DO NOTHING;` : ''}
  SET LOCAL ROLE authenticated;
  SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"${actor}"}';`;
const shopRpc = "SELECT public.admin_update_sales_mode_settings('managed',true);";
const productRpc = `SELECT public.admin_update_product_sales_mode('${main}','managed','${code}');`;

// One transaction per case, including settings, users and audit records. psql rolls back on disconnect too.
function run(sql: string) {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-XqAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'], {
    input: `BEGIN;
      INSERT INTO public.products(id,slug,name,price,currency,is_active) VALUES ('${main}','${main}','Main',99,'PLN',true),('${extra}','${extra}','Extra',25,'PLN',true);
      UPDATE public.shop_config SET managed_payments_enabled=false,default_sales_mode='direct';
      ${sql}
      ROLLBACK;`,
    encoding: 'utf8', stdio: 'pipe',
  }).trim();
}

describe('Product payment mode', () => {
  it('keeps new products direct even with a managed suggestion', () => {
    expect(run(`${enable} UPDATE public.shop_config SET default_sales_mode='managed';
      INSERT INTO public.products(slug,name) VALUES ('${actor}','Course') RETURNING sales_mode,stripe_tax_code;`)).toBe('direct|');
  });
  it('refuses managed while disabled', () => {
    expect(() => run(switchMode(main))).toThrow(/23514:.*managed_payments_disabled/);
  });
  it('checks the switch on insert too', () => {
    expect(() => run(`INSERT INTO public.products(slug,name,sales_mode,stripe_tax_code)
      VALUES ('${actor}','Course','managed','${code}');`)).toThrow(/23514:.*managed_payments_disabled/);
  });
  it.each([
    ["event_mode=true", 'products_managed_event'],
    ["allow_custom_price=true", 'products_managed_custom_price'],
    ["product_type='subscription'", 'products_managed_subscription'],
    [`checkout_profile='{"v":1,"modules":[{"id":"buyer","types":["person"],"bank_transfer_for":["person"]}]}'`, 'products_managed_bank_transfer'],
    ["stripe_tax_code=null", 'products_managed_tax_code'],
    ["stripe_tax_code='txcd_1234567a'", 'products_stripe_tax_code'],
    ["sales_mode='unknown'", 'products_sales_mode'],
  ])('refuses %s on a managed product', (change, constraint) => {
    expect(() => run(`${enable} ${switchMode(main)} UPDATE public.products SET ${change} WHERE id='${main}';`))
      .toThrow(new RegExp(`23514:.*${constraint}`));
  });
  it('accepts two managed products and an empty transfer list, preserving them when disabled', () => {
    expect(run(`${enable} ${switchMode(main)} ${switchMode(extra)} ${bump}
      UPDATE public.shop_config SET managed_payments_enabled=false;
      UPDATE public.products SET checkout_profile='{"v":1,"modules":[{"id":"buyer","types":["person"],"bank_transfer_for":[]}]}'
      WHERE id='${main}' RETURNING sales_mode;`)).toBe('managed');
  });
  it.each([
    ['new bump', switchMode(main) + bump],
    ['existing main', bump + switchMode(main)],
    ['existing add-on', bump + switchMode(extra)],
    ['replaced add-on', bump + `INSERT INTO public.products(id,slug,name) VALUES ('${actor}','${actor}','Other');` +
      switchMode(actor) + `UPDATE public.order_bumps SET bump_product_id='${actor}' WHERE main_product_id='${main}';`],
  ])('checks matching payment modes for %s', (_, sql) => {
    expect(() => run(enable + sql)).toThrow(/23514:.*bump_sales_mode_mismatch/);
  });
});

describe('Payment mode administration', () => {
  it.each([shopRpc, productRpc])('requires an administrator for %s', rpc => {
    expect(() => run(login(false) + rpc)).toThrow(/42501/);
    expect(() => run('SET LOCAL ROLE anon;' + rpc)).toThrow(/42501/);
  });
  it.each(['anon', 'authenticated'])('limits direct writes by %s', role => {
    for (const [table, column] of [['products','sales_mode'], ['products','stripe_tax_code'],
      ['shop_config','default_sales_mode'], ['shop_config','managed_payments_enabled']]) {
      expect(() => run(`SET LOCAL ROLE ${role}; UPDATE public.${table} SET ${column}=DEFAULT;`)).toThrow(/42501/);
    }
    expect(() => run(`SET LOCAL ROLE ${role}; INSERT INTO public.products(name,slug,sales_mode) VALUES ('New','${actor}','direct');`)).toThrow(/42501/);
  });
  it('preserves grants on existing product fields', () => {
    expect(run(`SELECT has_column_privilege('authenticated','public.products','price','UPDATE'),
      has_column_privilege('authenticated','public.products','slug','INSERT'),
      has_column_privilege('anon','public.products','price','UPDATE');`)).toBe('t|t|f');
  });
  it('records each change with its administrator and both values', () => {
    const rows = run(`${login(true)} ${shopRpc} ${productRpc} RESET ROLE;
      SELECT json_build_array(table_name,old_values,new_values) FROM public.audit_log
      WHERE performed_by='${actor}' AND operation='UPDATE' ORDER BY table_name;`);
    expect(rows.split('\n').map(line => JSON.parse(line))).toMatchObject([
      ['products', { id: main, sales_mode: 'direct', stripe_tax_code: null }, { id: main, sales_mode: 'managed', stripe_tax_code: code }],
      ['shop_config', { default_sales_mode: 'direct', managed_payments_enabled: false }, { default_sales_mode: 'managed', managed_payments_enabled: true }],
    ]);
  });
});

describe('Payment transaction snapshots', () => {
  const order = `INSERT INTO public.payment_transactions(product_id,session_id,customer_email,amount,currency,status)
    VALUES ('${main}','cs_test_${main.replaceAll('-', '')}','${main}@example.com',99,'USD','pending')`;
  const update = (fields: string) => `${order}; UPDATE public.payment_transactions SET ${fields} WHERE product_id='${main}'`;
  it.each(['sales_mode','tax_liability','presentment_amount','presentment_currency'])('reserves %s for settlement', column => {
    expect(() => run(`${order}; ${login(true)} UPDATE public.payment_transactions SET ${column}=DEFAULT WHERE product_id='${main}';`)).toThrow(/42501/);
  });
  it('keeps the existing order fields editable by admins', () => {
    expect(run(`${order}; ${login(true)} UPDATE public.payment_transactions SET metadata='{"note":"checked"}'
      WHERE product_id='${main}'; RESET ROLE; SELECT metadata->>'note' FROM public.payment_transactions WHERE product_id='${main}';`)).toBe('checked');
  });
  it('preserves product and order counts, amounts and modes when applying the release again', () => {
    const release = readFileSync(path.resolve(__dirname, '../../../../supabase/migrations/20261225090000_release_2026_12_7.sql'), 'utf8');
    const totals = `
      SELECT count(*),sum(price),bool_and(sales_mode='direct') FROM public.products WHERE id IN ('${main}','${extra}');
      SELECT count(*),sum(amount),bool_and(sales_mode IS NULL) FROM public.payment_transactions WHERE product_id='${main}';`;
    const result = run(`${order}; ${totals} ${release} ${totals}`).split('\n');
    expect(result.slice(0, 2)).toEqual(['2|124|t', '1|99|t']);
    expect(result.slice(-2)).toEqual(result.slice(0, 2));
  });
  it('leaves legacy rows nullable and accepts a complete presentment pair', () => {
    expect(run(`${order} RETURNING sales_mode IS NULL;
      UPDATE public.payment_transactions SET sales_mode='managed',presentment_amount=9836,presentment_currency='GBP',
      tax_liability='review' WHERE product_id='${main}' RETURNING presentment_amount,presentment_currency;`)).toBe('t\n9836|GBP');
  });
  it.each([
    ['presentment_amount=10', 'presentment_pair'],
    ["presentment_currency='GBP'", 'presentment_pair'],
    ["tax_liability='unknown'", 'tax_liability'],
    ["sales_mode='unknown'", 'sales_mode'],
    ["sales_mode='managed',base_amount=39600,base_currency='PLN',fx_rate=0.25,fx_rate_mid=0.25,fx_source='ecb',fx_margin_bps=0,fx_rate_at=now()", 'managed_fx'],
  ])('refuses %s', (fields, constraint) => {
    expect(() => run(update(fields) + ';')).toThrow(new RegExp(`23514:.*payment_transactions_${constraint}`));
  });
});

describe('place_order payment mode', () => {
  const session = 'cs_test_' + main.replaceAll('-', '');
  const email = main + '@example.com';
  const lines = [{ product_id: main, item_type: 'main_product', quantity: 1, unit_price: 99,
    total_price: 99, discounted_total: 99, currency: 'PLN', product_name: 'Main', tax_behavior: 'inclusive' }];
  const place = (extra: object = {}, cart = lines) => `SELECT public.place_order('${JSON.stringify({
    product_id: main, customer_email: email, session_id: session, currency: 'PLN', ...extra,
  })}', '${JSON.stringify(cart)}')->>'transaction_id';`;
  const managed = { sales_mode: 'managed' };
  const setup = `${enable} ${switchMode(main)}`;
  const read = `SELECT sales_mode,amount FROM public.payment_transactions WHERE session_id='${session}';`;
  it('stores direct by default', () => {
    expect(run(place() + read).split('\n').at(-1)).toBe('direct|9900');
  });
  it('returns the same managed order and one line on retry', () => {
    const [first, second, saved, count] = run(setup + place(managed) + place(managed) + read +
      `SELECT count(*) FROM public.payment_line_items li JOIN public.payment_transactions t ON t.id=li.transaction_id
       WHERE t.session_id='${session}';`).split('\n');
    expect(second).toEqual(first);
    expect([saved, count]).toEqual(['managed|9900', '1']);
  });
  it('refuses a second direct placement for the same session', () => {
    expect(() => run(place() + place())).toThrow(/23505/);
  });
  it.each([
    ['quantity at the same total', { quantity: 2, unit_price: 49.5 }],
    ['amount', { discounted_total: 98 }],
  ])('refuses a managed retry with another %s', (_, change) => {
    expect(() => run(setup + place(managed) + place(managed, [{ ...lines[0], ...change }]))).toThrow(/23505/);
  });
  it('refuses managed with an exchange rate before pricing', () => {
    expect(() => run(setup + place({ ...managed, fx: { base_currency: 'PLN', base_amount: 9900, fx_rate: 0.25,
      fx_rate_mid: 0.25, fx_margin_bps: 0, fx_source: 'ecb', fx_rate_at: new Date().toISOString() }, currency: 'EUR' })))
      .toThrow(/managed_fx/);
  });
  it('rechecks the product mode on placement', () => {
    expect(() => run(setup + place())).toThrow(/sales_mode_mismatch/);
  });
  it('settles an older abandoned cart once after a new session opens', () => {
    const complete = `SELECT public.process_stripe_payment_completion_with_bump(
      session_id_param => '${session}', product_id_param => '${main}', customer_email_param => '${email}',
      amount_total => 9900, currency_param => 'PLN')->>'success';`;
    const rows = run(setup + place(managed) +
      `UPDATE public.payment_transactions SET status='abandoned' WHERE session_id='${session}';` +
      place({ ...managed, session_id: session + 'new' }) + complete + complete +
      `SELECT status,sales_mode FROM public.payment_transactions WHERE product_id='${main}' ORDER BY session_id;
       SELECT count(*) FROM public.guest_purchases WHERE session_id='${session}';`);
    expect(rows.split('\n').slice(-5)).toEqual(['true', 'true', 'completed|managed', 'pending|managed', '1']);
  });
});
