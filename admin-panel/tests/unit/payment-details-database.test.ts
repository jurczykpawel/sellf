/** Real PostgREST projections used by the transaction dialog. */
import { createClient } from '@supabase/supabase-js';
import { afterAll, expect, it, vi } from 'vitest';
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) => fn({ dataClient: createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!) }) }));
import { getPaymentDetailSections } from '@/lib/actions/payment-details';
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const id = crypto.randomUUID();
afterAll(async () => {
  await db.from('payment_transactions').delete().eq('product_id', id).throwOnError();
  await db.from('products').delete().eq('id', id).throwOnError();
});
it('loads its own order through all real relation projections', async () => {
 await db.from('products').insert({ id, name: 'Details', slug: `details-${id}`, price: 1, currency: 'USD', is_active: true }).throwOnError();
 const tx = await db.from('payment_transactions').insert({
   product_id: id, customer_email: `${id}@example.com`, amount: 100, currency: 'USD', status: 'completed', session_id: `cs_${id.replaceAll('-', '')}`,
 }).select('id').single();
 expect(tx.error).toBeNull();
 const result = await getPaymentDetailSections(tx.data!.id);
 expect(result.success).toBe(true);
 for (const section of Object.values(result.data!)) expect(section.success, JSON.stringify(section)).toBe(true);
});
