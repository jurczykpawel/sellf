/**
 * Coupon accounting through the shared completion RPC. A Stripe payment is already taken when completion runs, so a
 * coupon that can no longer be counted (limit per person or in total, product, e-mail, currency) never drops the
 * order: it is completed at the charged price, the coupon is not counted, and the payment waits for the administrator
 * (reconciliation record with the order id, refund from the order). @see tests/stripe-live/embed-completion.spec.ts
 */
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { PENDING_GUEST_EMAIL } from '@/lib/orders/guest-email';

interface CouponCheckResult {
  valid: boolean;
  error?: string;
}

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const anon = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
let productId: string, couponId: string, code: string, email: string;
async function complete(session: string, buyer = email, amount = 9000) {
  return db.rpc('process_stripe_payment_completion_with_bump', {
    session_id_param: session, product_id_param: productId, customer_email_param: buyer,
    amount_total: amount, currency_param: 'PLN', coupon_id_param: couponId,
  });
}
const sessionId = () => `cs_${crypto.randomUUID().replaceAll('-', '')}`;
async function expectPaidOrderAwaitingAdmin(session: string, reason: string): Promise<void> {
  const tx = await db.from('payment_transactions').select('id,status,amount,order_number,metadata').eq('session_id', session).single();
  expect(tx.error).toBeNull();
  expect(tx.data).toMatchObject({ status: 'completed', metadata: { coupon_not_redeemed: reason } });
  expect((await db.from('coupon_redemptions').select('id').eq('transaction_id', tx.data!.id)).data).toEqual([]);
  const record = await db.from('admin_actions').select('target_type,details')
    .eq('action', 'stripe_payment_needs_reconciliation').eq('target_id', session).single();
  expect(record.error).toBeNull();
  expect(record.data).toMatchObject({ target_type: 'stripe_payment', details: { reason: 'coupon_not_redeemed',
    coupon_error: reason, coupon_id: couponId, transaction_id: tx.data!.id, order_number: tx.data!.order_number, session_id: session, product_id: productId,
    amount: tx.data!.amount, currency: 'PLN' } });
}
beforeEach(async () => {
  expect((await db.from('rate_limits').delete().eq('function_name', 'verify_coupon')).error).toBeNull();
  email = `embed-${crypto.randomUUID()}@example.com`; code = `EMBED-${crypto.randomUUID()}`;
  const product = await db.from('products').insert({ slug: `embed-${crypto.randomUUID()}`, name: 'Embedded course', price: 100,
    currency: 'PLN', is_active: true, vat_exempt: true, price_includes_vat: true }).select('id').single();
  expect(product.error).toBeNull(); productId = product.data!.id;
  const coupon = await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 10,
    usage_limit_per_user: 1, usage_limit_global: 2, allowed_product_ids: [productId] }).select('id').single();
  expect(coupon.error).toBeNull(); couponId = coupon.data!.id;
});
afterEach(async () => {
  const sessions = (await db.from('payment_transactions').select('session_id').eq('product_id', productId)).data ?? [];
  if (sessions.length) await db.from('admin_actions').delete().eq('action', 'stripe_payment_needs_reconciliation')
    .in('target_id', sessions.map(row => row.session_id));
  for (const table of ['coupon_redemptions', 'coupon_reservations']) await db.from(table).delete().eq('coupon_id', couponId);
  for (const table of ['guest_purchases', 'payment_transactions']) await db.from(table).delete().eq('product_id', productId);
  await db.from('coupons').delete().eq('id', couponId);
  await db.from('products').delete().eq('id', productId);
});
describe('embedded coupon completion', () => {
  it('reserves at completion for a newly collected email and completes once', async () => {
    const session = sessionId();
    const results = await Promise.all([complete(session), complete(session)]);
    for (const result of results) { expect(result.error).toBeNull(); expect(result.data).toMatchObject({ success: true }); }
    expect((await db.from('coupon_redemptions').select('customer_email').eq('coupon_id', couponId)).data).toEqual([{ customer_email: email }]);
    expect((await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data?.current_usage_count).toBe(1);
    // E1-B1: the same e-mail pays a second embedded session with the code already used up for it.
    const second = sessionId();
    const repeated = await complete(second);
    expect(repeated.error).toBeNull(); expect(repeated.data).toMatchObject({ success: true });
    await expectPaidOrderAwaitingAdmin(second, 'You have already used this code');
    expect((await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data?.current_usage_count).toBe(1);
    // A redelivered webhook of that payment stays one order and one reconciliation record.
    expect((await complete(second)).data).toMatchObject({ success: true });
    expect((await db.from('payment_transactions').select('id').eq('session_id', second)).data).toHaveLength(1);
  });
  it('serializes separate purchases for the same person and records both payments', async () => {
    const sessions = [sessionId(), sessionId()];
    const results = await Promise.all(sessions.map(session => complete(session)));
    for (const result of results) { expect(result.error).toBeNull(); expect(result.data).toMatchObject({ success: true }); }
    expect((await db.from('coupon_redemptions').select('id').eq('coupon_id', couponId)).data).toHaveLength(1);
    const flagged = (await db.from('payment_transactions').select('session_id,metadata').in('session_id', sessions)).data!
      .filter(row => (row.metadata as Record<string, unknown>).coupon_not_redeemed);
    expect(flagged).toHaveLength(1);
    await expectPaidOrderAwaitingAdmin(flagged[0].session_id, 'You have already used this code');
  });
  it('honors another buyer reservation and the global limit', async () => {
    expect((await db.rpc('verify_coupon', { code_param: code, product_id_param: productId, customer_email_param: 'reserved@example.com', currency_param: 'PLN' })).data).toMatchObject({ valid: true });
    expect((await complete(sessionId())).data).toMatchObject({ success: true });
    const overLimit = sessionId();
    expect((await complete(overLimit, 'other@example.com')).data).toMatchObject({ success: true });
    await expectPaidOrderAwaitingAdmin(overLimit, 'Code usage limit reached');
    expect((await complete(sessionId(), 'reserved@example.com')).data).toMatchObject({ success: true });
    expect((await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data?.current_usage_count).toBe(2);
  });
  it.each([['email', 'Code not authorized for this email'], ['product', 'Code not valid for this product'],
    ['currency', 'Code invalid for this currency']])('records a paid order whose coupon no longer fits the %s', async (kind, reason) => {
    if (kind === 'currency') await db.from('coupons').update({ discount_type: 'fixed', discount_value: 10, currency: 'USD' }).eq('id', couponId);
    if (kind === 'email') await db.from('coupons').update({ allowed_emails: ['other@example.com'] }).eq('id', couponId);
    if (kind === 'product') await db.from('coupons').update({ allowed_product_ids: [crypto.randomUUID()] }).eq('id', couponId);
    const session = sessionId(); const result = await complete(session);
    expect(result.error).toBeNull(); expect(result.data).toMatchObject({ success: true });
    await expectPaidOrderAwaitingAdmin(session, reason);
    expect((await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data?.current_usage_count).toBe(0);
    expect((await db.from('coupon_reservations').select('id').eq('coupon_id', couponId)).data).toEqual([]);
  });
  it('keeps an amount rejection atomic', async () => {
    const session = sessionId(); const result = await complete(session, email, 10001);
    expect(result.error || !result.data?.success).toBeTruthy();
    expect((await db.from('payment_transactions').select('id').eq('session_id', session)).data).toEqual([]);
    expect((await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data?.current_usage_count).toBe(0);
    expect((await db.from('coupon_reservations').select('id').eq('coupon_id', couponId)).data).toEqual([]);
  });
});

async function preparePayment(form: boolean): Promise<string> {
  const session = sessionId();
  const verified = await db.rpc('verify_coupon', { code_param: code, product_id_param: productId,
    customer_email_param: form ? email : undefined, currency_param: 'PLN' });
  expect(verified.error).toBeNull(); expect(verified.data).toMatchObject({ valid: true });
  if (form) await place(session, email);
  return session;
}
async function place(session: string, customer: string): Promise<void> {
  const placed = await db.rpc('place_order', {
    p_order: { payment_provider: 'stripe', product_id: productId, customer_email: customer,
      session_id: session, coupon_id: couponId, currency: 'PLN' },
    p_lines: [{ product_id: productId, item_type: 'main_product', product_name: 'Embedded course',
      quantity: 1, unit_price: 100, total_price: 100, discounted_total: 90,
      currency: 'PLN', tax_behavior: 'inclusive', vat_rate: 0, vat_exempt: true }],
  });
  expect(placed.error).toBeNull(); expect(placed.data).toMatchObject({ success: true });
}
async function expectCompleted(session: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await complete(session);
    expect(result.error).toBeNull(); expect(result.data).toMatchObject({ success: true });
  }
  expect((await db.from('payment_transactions').select('status,amount').eq('session_id', session)).data)
    .toEqual([{ status: 'completed', amount: 9000 }]);
  expect((await db.from('coupon_redemptions').select('customer_email').eq('coupon_id', couponId)).data)
    .toEqual([{ customer_email: email }]);
  expect((await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data?.current_usage_count).toBe(1);
}
for (const form of [false, true]) describe(form ? 'reserved form payment' : 'embed email collected during payment', () => {
  it.each([5, 101])('completes after %i earlier coupon checks', async count => {
    const session = await preparePayment(form);
    const checks: CouponCheckResult[] = JSON.parse(execFileSync('docker', [
      'exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1',
      '-v', `coupon_code=${code}`, '-v', `product_id=${productId}`, '-v', `buyer_email=${email}`, '-v', `check_count=${count}`,
    ], { encoding: 'utf8', input: `
      BEGIN;
      SET LOCAL ROLE service_role;
      SET LOCAL request.jwt.claims = '{"role":"service_role"}';
      SELECT jsonb_agg(public.verify_coupon(
        CASE WHEN :check_count = 5 THEN :'coupon_code' ELSE 'CHECK-' || i || '-' || :'coupon_code' END,
        :'product_id'::uuid, CASE WHEN :check_count = 5 THEN :'buyer_email' ELSE NULL END, 'PLN', false
      )) FROM generate_series(1, :check_count) i;
      COMMIT;
    ` }));
    expect(checks).toHaveLength(count);
    if (count === 5) expect(checks.every(check => check.valid)).toBe(true);
    else expect(checks.every(check => !check.valid)).toBe(true);
    await expectCompleted(session);
  });
  it.each(['expired', 'inactive', 'future'])('completes a paid session after coupon becomes %s', async state => {
    const session = await preparePayment(form);
    const changed = await db.from('coupons').update(state === 'expired' ? { expires_at: '2000-01-01T00:00:00Z' }
      : state === 'future' ? { starts_at: '2099-01-01T00:00:00Z' } : { is_active: false }).eq('id', couponId);
    expect(changed.error).toBeNull();
    const selectedAgain = await db.rpc('verify_coupon', { code_param: code, product_id_param: productId, customer_email_param: email, currency_param: 'PLN' });
    expect(selectedAgain.error).toBeNull(); expect(selectedAgain.data).toMatchObject({ valid: false });
    await expectCompleted(session);
  });
});

describe('completion reservation constraints', () => {
  it('can reserve a second buyer while completing a buyer with an expired hold', async () => {
    expect((await db.from('coupon_reservations').insert({ coupon_id: couponId, customer_email: email,
      expires_at: '2000-01-01T00:00:00Z' })).error).toBeNull();
    const [reserved, completed] = await Promise.all([
      db.rpc('verify_coupon', { code_param: code, product_id_param: productId, customer_email_param: 'reserved@example.com', currency_param: 'PLN' }),
      complete(sessionId()),
    ]);
    expect(reserved.error).toBeNull(); expect(reserved.data).toMatchObject({ valid: true });
    expect(completed.error).toBeNull(); expect(completed.data).toMatchObject({ success: true });
  });
  it('keeps the reservation helper private', async () => {
    const result = await anon.rpc('_reserve_coupon', { coupon_id_param: couponId, product_id_param: productId,
      customer_email_param: email, currency_param: 'PLN' });
    expect(result.error?.code).toBe('42501');
  });
  it.each(['person', 'global'])('retains the %s limit after coupon expiry', async limit => {
    const pending = await preparePayment(false);
    expect((await complete(sessionId(), limit === 'person' ? email : 'other@example.com')).data).toMatchObject({ success: true });
    if (limit === 'global') {
      const reserved = await db.rpc('verify_coupon', { code_param: code, product_id_param: productId,
        customer_email_param: 'reserved@example.com', currency_param: 'PLN' });
      expect(reserved.data).toMatchObject({ valid: true });
    }
    expect((await db.from('coupons').update({ expires_at: '2000-01-01T00:00:00Z' }).eq('id', couponId)).error).toBeNull();
    const result = await complete(pending);
    expect(result.error).toBeNull(); expect(result.data).toMatchObject({ success: true });
    await expectPaidOrderAwaitingAdmin(pending, limit === 'person' ? 'You have already used this code' : 'Code usage limit reached');
    expect((await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data?.current_usage_count).toBe(1);
  });
});

// The embedded checkout without a buyer address holds the code for its session only.
describe('limit per person on a session held without an address', () => {
  async function held(): Promise<string> {
    const session = sessionId();
    await place(session, PENDING_GUEST_EMAIL);
    const hold = await db.rpc('hold_checkout_session', { p_session_id: session, p_product_id: productId, p_coupon_id: couponId,
      p_quantity: 1, p_unit_price: 100, p_currency: 'PLN', p_email: null, p_source: null,
      p_expires_at: new Date(Date.now() + 3600_000).toISOString(), p_store: true });
    expect(hold.error).toBeNull(); expect(hold.data).toMatchObject({ ok: true });
    return session;
  }
  const usage = async () => (await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data?.current_usage_count;
  it('counts the first purchase and another buyer', async () => {
    for (const buyer of [email, `other-${email}`]) {
      const session = await held();
      expect((await complete(session, buyer)).data).toMatchObject({ success: true });
      expect((await db.from('payment_transactions').select('metadata').eq('session_id', session).single()).data?.metadata)
        .not.toHaveProperty('coupon_not_redeemed');
    }
    expect(await usage()).toBe(2);
  });
  it.each([['the same address', (value: string) => value], ['the address in capitals', (value: string) => value.toUpperCase()]])(
    'records a second paid order for %s without counting the code', async (_name, written) => {
      expect((await complete(await held())).data).toMatchObject({ success: true });
      const second = await held();
      for (let delivery = 0; delivery < 2; delivery++) {
        const result = await complete(second, written(email));
        expect(result.error).toBeNull(); expect(result.data).toMatchObject({ success: true });
      }
      expect((await db.from('payment_transactions').select('id').eq('session_id', second)).data).toHaveLength(1);
      await expectPaidOrderAwaitingAdmin(second, 'You have already used this code');
      expect(await usage()).toBe(1);
      expect((await db.from('coupon_reservations').select('id').eq('coupon_id', couponId)).data).toEqual([]);
    });
});
