/**
 * Fixtures of the paid-cart tests: the real checkout routes and database, only Stripe is fake.
 * Import `../holds/mocks` first in the test file. REQUIRES: Supabase running locally.
 */
import { execFileSync } from 'node:child_process';
import { afterAll } from 'vitest';
import { db, mail, openCheckout, product, sessions } from '../../helpers/shop-checkout';
import { getTestDatabaseContainer } from '../../helpers/database-container';

export const sql = (statement: string): string => execFileSync('docker',
  ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();

const made: string[] = [], users: string[] = [];
// Orders left behind would count in the shop-wide statistics other tests read.
afterAll(async () => {
  if (made.length) {
    const ids = made.map(id => `'${id}'`).join(',');
    sql(`DELETE FROM public.coupons WHERE oto_offer_id IN (SELECT id FROM public.oto_offers WHERE source_product_id IN (${ids}));
      DELETE FROM public.business_events WHERE product_id IN (${ids});
      DELETE FROM public.guest_purchases WHERE product_id IN (${ids});
      DELETE FROM public.payment_transactions WHERE product_id IN (${ids});
      DELETE FROM public.admin_actions WHERE details->>'product_id' IN (${ids});
      DELETE FROM public.oto_offers WHERE source_product_id IN (${ids});
      DELETE FROM public.products WHERE id IN (${ids});`);
  }
  for (const id of users) await db.auth.admin.deleteUser(id);
});

export async function item(values: Record<string, unknown> = {}) {
  const row = await product(values);
  made.push(row.id);
  return row;
}

export async function account(email: string): Promise<string> {
  const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  return data.user.id;
}

export const profileOf = (participants: Record<string, unknown> = {}) => ({ v: 1, modules: [
  { id: 'buyer', types: ['person'] }, { id: 'quantity', min: 1, max: 10, mode: 'checkout' },
  { id: 'participants', required: true, prefill_from_buyer: false, ...participants },
] });

export const people = (count: number) => Array.from({ length: count }, () => ({ first_name: 'Pat', last_name: 'Member', email: mail('member') }));
export const buyerValues = (email: string, quantity: number, list?: unknown[]) => ({ moduleValues: {
  buyer: { type: 'person', first_name: 'Ann', last_name: 'Buyer', email }, quantity, participants: list ?? [] } });

export async function bump(mainId: string, days: number | null, values: Record<string, unknown> = {}) {
  const added = await item({ price: 20, ...values });
  const { error } = await db.from('order_bumps').insert({ main_product_id: mainId, bump_product_id: added.id, bump_price: 10, bump_title: 'Add-on', access_duration_days: days });
  if (error) throw error;
  return added;
}

/** A changed cart reaches the same open session, as the checkout page does it. */
export const reopen = (opened: { body: any }, body: Record<string, unknown>) =>
  openCheckout({ ...body, clientSecret: opened.body.clientSecret, bindingToken: opened.body.bindingToken });

/** The webhook's completion call, with what the charged session carries. */
export async function settle(sessionId: string, email: string, charged = sessions.get(sessionId)!) {
  const meta = charged.metadata, bumps = (meta.bump_product_ids || '').split(',').filter(Boolean);
  const { data, error } = await db.rpc('process_stripe_payment_completion_with_bump', {
    session_id_param: sessionId, product_id_param: meta.product_id, customer_email_param: email,
    amount_total: charged.amount_subtotal, currency_param: 'PLN', stripe_payment_intent_id: `pi_${sessionId.slice(8)}`,
    user_id_param: meta.user_id || undefined, coupon_id_param: meta.coupon_id || undefined,
    bump_product_ids_param: bumps.length ? bumps : undefined, allow_inactive_product_param: true,
    cart_version_param: meta.sellf_cart_version ? Number(meta.sellf_cart_version) : undefined,
  });
  if (error) throw error;
  const result = data as { success: boolean };
  if (!result.success) throw new Error(JSON.stringify(data));
  return (await db.from('payment_transactions').select('*').eq('session_id', sessionId).single()).data!;
}

/** Days of access the address holds for the product: null = no end, undefined = no access. */
export function days(email: string, productId: string): number | null | undefined {
  const found = sql(`SELECT coalesce(round(extract(epoch FROM a.access_expires_at - now())/86400)::text,'forever')
    FROM public.user_product_access a JOIN auth.users u ON u.id=a.user_id WHERE u.email='${email}' AND a.product_id='${productId}';`);
  return found === '' ? undefined : found === 'forever' ? null : Number(found);
}
