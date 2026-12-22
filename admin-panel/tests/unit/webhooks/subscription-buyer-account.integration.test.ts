/** Which account and Stripe customer a subscription event belongs to, on the local database. */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { deleteAuthUsers, deleteChecked } from '../../helpers/db-cleanup';

vi.mock('@/lib/services/webhook-service', () => ({ WebhookService: { trigger: vi.fn().mockResolvedValue(undefined) } }));
import { handleSubscriptionCreated } from '@/app/api/webhooks/stripe/subscription-handlers';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = crypto.randomUUID().slice(0, 8);
const users: string[] = [];
let productId: string;

beforeAll(async () => {
  const { data, error } = await db.from('products').insert({ name: 'Plan', slug: `buyer-account-${run}`, price: 0, currency: 'PLN', product_type: 'subscription',
    billing_interval: 'month', billing_interval_count: 1, recurring_price: 49 }).select('id').single();
  if (error) throw error;
  productId = data.id;
});
afterAll(async () => {
  for (const table of ['user_product_access', 'subscriptions']) await deleteChecked(table, db.from(table).delete().eq('product_id', productId));
  await deleteChecked('products', db.from('products').delete().eq('id', productId));
  await deleteAuthUsers(db, users);
});

async function account(name: string, customer?: string) {
  const email = `${name}-${run}@example.com`;
  const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  if (customer) expect((await db.from('stripe_customers').insert({ user_id: data.user.id, stripe_customer_id: customer })).error).toBeNull();
  return { id: data.user.id, email };
}
async function subscribe(email: string, customer: string, metadata: Record<string, string> = {}, status = 'active') {
  const id = `sub_${crypto.randomUUID().slice(0, 12)}`;
  const now = Math.floor(Date.now() / 1000);
  const sub = { id, customer: { id: customer, email }, status, metadata: { product_id: productId, ...metadata }, cancel_at_period_end: false, canceled_at: null, trial_end: null, latest_invoice: null,
    items: { data: [{ price: { id: `price_${id}`, unit_amount: 4900, currency: 'pln', recurring: { interval: 'month', interval_count: 1 } }, current_period_start: now, current_period_end: now + 2_592_000 }] } };
  expect(await handleSubscriptionCreated(sub as never, db as never, db as never, { subscriptions: { retrieve: async () => sub } } as never)).toMatchObject({ processed: true });
  return (await db.from('subscriptions').select('user_id').eq('stripe_subscription_id', id).single()).data!.user_id;
}
const customerOf = async (id: string) => (await db.from('stripe_customers').select('stripe_customer_id').eq('user_id', id).maybeSingle()).data?.stripe_customer_id;

it('keeps the Stripe customer an account already has', async () => {
  const buyer = await account('mapped', `cus_own_${run}`);
  expect(await subscribe(buyer.email, `cus_other_${run}`, { user_id: buyer.id }, 'incomplete')).toBe(buyer.id);
  expect(await customerOf(buyer.id)).toBe(`cus_own_${run}`);
});
it('links no Stripe customer to an account from an unpaid guest subscription on its address', async () => {
  const buyer = await account('guest');
  expect(await subscribe(buyer.email, `cus_guest_${run}`, {}, 'incomplete')).toBe(buyer.id);
  expect(await customerOf(buyer.id)).toBeUndefined();
});
it('links the customer of a signed-in subscription to the account', async () => {
  const buyer = await account('first');
  expect(await subscribe(buyer.email, `cus_first_${run}`, { user_id: buyer.id })).toBe(buyer.id);
  expect(await customerOf(buyer.id)).toBe(`cus_first_${run}`);
});
it('treats a user_id that is not a UUID as a guest', async () => {
  const buyer = await account('foreign-id');
  expect(await subscribe(buyer.email, `cus_foreign_${run}`, { user_id: 'klient-17' })).toBe(buyer.id);
  expect(await customerOf(buyer.id)).toBeUndefined();
});
it('binds a signed-in subscription to its account, not to the address of the Stripe customer', async () => {
  const [buyer, other] = [await account('buyer'), await account('other')];
  expect(await subscribe(other.email, `cus_buyer_${run}`, { user_id: buyer.id })).toBe(buyer.id);
  expect(await customerOf(other.id)).toBeUndefined();
});
it('uses the address when the named account no longer exists', async () => {
  const buyer = await account('gone');
  expect(await subscribe(buyer.email, `cus_gone_${run}`, { user_id: crypto.randomUUID() })).toBe(buyer.id);
});
