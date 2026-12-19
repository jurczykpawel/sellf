/**
 * A history import is silent end to end: after a batch with customers, paid / refunded orders (lines, invoice,
 * attribution, access) and standalone access, every scheduled job and the business-events worker run, and still
 * nobody is mailed, no business event or webhook is queued, no commission accrues and the imported invoice stays
 * as the previous shop left it. Accounts are created the way the import API creates them (confirmed, no mail).
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W415: import RPC)
 */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { searchMessages } from '../helpers/mailpit';
import { API_URL } from './setup';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
/** Seeded co-creator membership (supabase/seed.sql, W220). */
const creatorMember = 'af000000-0000-4000-a000-000000000020';
const cron = (job?: string) => fetch(`${API_URL}/api/cron${job ? `?job=${job}` : ''}`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });

describe('history import', () => {
  it('mails nobody and queues nothing, even after every scheduled job ran', async () => {
    const run = randomUUID().slice(0, 8), source = `w415q${run}`;
    const emails = [`w415-anna-${run}@example.com`, `w415-jan-${run}@example.com`];
    const users: string[] = [], products: string[] = [];
    let batch: string | undefined;
    const since = new Date().toISOString();
    try {
      for (const [index, email] of emails.entries()) {
        const created = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: `W415 ${index}` },
          app_metadata: { sellf_import: { source, ref: `c-${index}` } } });
        expect(created.error).toBeNull(); users.push(created.data.user!.id);
      }
      const inserted = await db.from('products').insert([
        { name: 'W415 workshop', slug: `w415-workshop-${run}`, price: 199, currency: 'PLN', is_refundable: true, refund_period_days: 30,
          checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 5, mode: 'checkout' }, { id: 'participants', required: true, prefill_from_buyer: false, allow_later: true }] } },
        { name: 'W415 recording', slug: `w415-recording-${run}`, price: 49, currency: 'PLN', is_refundable: false, refund_period_days: null, checkout_profile: null },
      ]).select('id');
      expect(inserted.error).toBeNull(); products.push(...inserted.data!.map(row => row.id));
      expect((await db.from('affiliate_cocreator_rules').insert({ product_id: products[0], revision: 1, member_id: creatorMember, percentage_bps: 1000 })).error).toBeNull();
      const { data: admin } = await db.from('admin_users').select('user_id').limit(1).single();
      const opened = await db.from('import_batches').insert({ source_system: source, created_by: admin!.user_id }).select('id').single();
      expect(opened.error).toBeNull(); batch = opened.data!.id;

      const order = (ref: string, email: string, extra: Record<string, unknown>) => ({ kind: 'order', ref, email, placed_at: '2026-03-12T10:15:00Z',
        currency: 'PLN', total: 24800, status: 'paid', gateway: 'Tpay', provider_payment_ref: `TR-${ref}`,
        lines: [{ product: products[0], unit_price: 19900 }, { product: products[1], unit_price: 4900 }], ...extra });
      const { data, error } = await db.rpc('import_history_items', { p_batch: batch, p_items: [
        { kind: 'customer', ref: 'c-0', email: emails[0] }, { kind: 'customer', ref: 'c-1', email: emails[1] },
        order('o-1', emails[0], { access: [{ product: products[0], expires_at: '2027-03-12T10:15:00Z' }, { product: products[1] }],
          invoice: { provider: 'fakturownia', provider_domain: 'w415.fakturownia.pl', provider_invoice_id: `inv-${run}`, number: `FV ${run}`, view_url: `https://w415.fakturownia.pl/invoice/${run}` },
          attribution: { mode: 'url', consent: 'none', last: { source: 'newsletter', medium: 'email' } } }),
        order('o-2', emails[1], { status: 'refunded', refunded_at: '2026-03-20T08:00:00Z' }),
        order('o-3', emails[1], { status: 'partially_refunded', refunded_total: 4900, access: [{ product: products[0], granted_at: '2026-03-12T10:16:40Z', expires_at: '2026-04-12T10:16:40Z' }] }),
        { kind: 'access', ref: 'a-1', email: emails[1], product: products[1], granted_at: '2025-01-01T00:00:00Z', expires_at: '2025-02-01T00:00:00Z' },
      ], p_dry_run: false });
      expect(error).toBeNull();
      expect(data.counts).toEqual({ created: 6, unchanged: 0, conflict: 0, invalid: 0 });
      const orders = (await db.from('payment_transactions').select('id').eq('source_system', source)).data!.map(row => row.id);
      expect(orders).toHaveLength(3);

      const { available } = await (await cron()).json() as { available: string[] };
      expect(available.length).toBeGreaterThan(10);
      for (const job of available) expect((await cron(job)).status, job).toBe(200);
      expect((await cron('business-events')).status).toBe(200);

      const events = await db.from('business_events').select('event_type').gte('created_at', since).or(`product_id.in.(${products.join(',')}),payload->customer->>userId.in.(${users.join(',')})`);
      expect(events.error).toBeNull();
      expect(events.data!.filter(event => !event.event_type.startsWith('product.'))).toEqual([]);
      expect((await db.from('affiliate_work').select('payment_id').in('payment_id', orders)).data).toEqual([]);
      expect((await db.from('auth_mail_retries').select('email').in('email', emails)).data).toEqual([]);
      for (const email of emails) expect(await searchMessages(email)).toEqual([]);
      expect((await db.from('invoices').select('transaction_id,status,payment_synced,attempts,error').in('transaction_id', orders)).data)
        .toEqual([{ transaction_id: expect.any(String), status: 'issued', payment_synced: true, attempts: 1, error: null }]);
      expect((await db.from('payment_transactions').select('participants_mail_sent_at').in('id', orders)).data!.every(row => row.participants_mail_sent_at === null)).toBe(true);
    } finally {
      const orders = (await db.from('payment_transactions').select('id').eq('source_system', source)).data?.map(row => row.id) ?? [];
      await db.from('invoices').delete().in('transaction_id', orders);
      await db.from('payment_line_items').delete().in('transaction_id', orders);
      await db.from('user_product_access').delete().in('product_id', products);
      await db.from('payment_transactions').delete().in('id', orders);
      if (batch) { await db.from('import_items').delete().eq('batch_id', batch); await db.from('import_batches').delete().eq('id', batch); }
      await db.from('affiliate_cocreator_rules').delete().in('product_id', products);
      await db.from('products').delete().in('id', products);
      for (const id of users) await db.auth.admin.deleteUser(id);
    }
  }, 120000);
});
