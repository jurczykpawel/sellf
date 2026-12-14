/**
 * The shared coupon cleanup removes an order that a checkout request was still saving with the
 * coupon while the cleanup ran (release gate: oto-system.spec.ts failed on
 * checkout_cart_versions_coupon_id_fkey).
 * @see tests/helpers/db-cleanup.ts deleteCoupons
 */
import { spawn } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { afterAll, expect, it } from 'vitest';
import { deleteCoupons } from '../helpers/db-cleanup';
import { getTestDatabaseContainer } from '../helpers/database-container';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const tag = crypto.randomUUID().slice(0, 8);
let productId: string | undefined;

async function checked<T>({ data, error }: { data: T; error: unknown }): Promise<NonNullable<T>> { if (error) throw error; return data!; }

afterAll(async () => {
  if (productId) await db.from('products').delete().eq('id', productId);
});

it('removes an order saved with the coupon while the cleanup runs', async () => {
  productId = (await checked(await db.from('products').insert({ name: `Late order ${tag}`, slug: `late-order-${tag}`, price: 10, currency: 'PLN', is_active: true }).select('id').single())).id;
  const couponId = (await checked(await db.from('coupons').insert({ code: `LATE_${tag}`, discount_type: 'percentage', discount_value: 10 }).select('id').single())).id;
  // A checkout request's transaction: the order row exists but is not committed yet.
  const writer = spawn('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const writerDone = new Promise<number | null>(resolve => writer.on('close', resolve));
  const started = new Promise<void>(resolve => writer.stdout.on('data', chunk => { if (String(chunk).includes('inserted')) resolve(); }));
  writer.stdin.end(`BEGIN;
INSERT INTO public.payment_transactions (product_id, customer_email, amount, currency, status, payment_provider, session_id, coupon_id)
  VALUES ('${productId}', 'late-order-${tag}@example.com', 900, 'PLN', 'pending', 'stripe', 'cs_late_${tag}', '${couponId}');
\\echo inserted
SELECT pg_sleep(2);
COMMIT;`);
  await started;

  await deleteCoupons([couponId]);

  expect(await writerDone).toBe(0);
  expect((await checked(await db.from('coupons').select('id').eq('id', couponId)))).toHaveLength(0);
  expect((await checked(await db.from('payment_transactions').select('id').eq('session_id', `cs_late_${tag}`)))).toHaveLength(0);
});
