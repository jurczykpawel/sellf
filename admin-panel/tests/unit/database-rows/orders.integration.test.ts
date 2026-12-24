/** A buyer reads of their own order only what their pages show (F-e58e4e4132), and Realtime sends new orders only (DB-08). */
import { beforeAll, describe, expect, it } from 'vitest';
import { account, order, product, sql, db, type Account } from './db';

let buyer: Account, admin: Account, item: string, paid: { id: string; session: string };
beforeAll(async () => {
  [buyer, admin] = [await account(), await account({ admin: true })];
  item = (await product()).id;
  paid = order(item, buyer);
});

describe('pages that read orders with the account’s own session', () => {
  it('"My purchases" reads its lines and orders', async () => {
    const lines = await buyer.client.from('payment_line_items').select('id, transaction_id, total_price').eq('transaction_id', paid.id);
    expect(lines.data).toHaveLength(1);
    const orders = await buyer.client.from('payment_transactions').select('id, metadata, refunded_at, order_details').in('id', [paid.id]);
    expect(orders.error).toBeNull();
    expect(orders.data).toHaveLength(1);
  });

  it('the refund request list reads the order’s date and amount', async () => {
    const found = await buyer.client.from('payment_transactions').select('id, created_at, amount, currency').in('id', [paid.id]);
    expect(found.data).toEqual([expect.objectContaining({ amount: 12300, currency: 'PLN' })]);
  });

  it('the payment status page finds the order by its Stripe ids', async () => {
    const bySession = await buyer.client.from('payment_transactions').select('metadata').eq('session_id', paid.session).limit(1).maybeSingle();
    expect(bySession.data?.metadata).toEqual({ full_name: 'Ann Buyer' });
    expect((await buyer.client.from('payment_transactions').select('metadata').eq('stripe_payment_intent_id', 'pi_none').limit(1).maybeSingle()).error).toBeNull();
  });

  it('the administrator’s currency list reads paid orders', async () => {
    const found = await admin.client.from('payment_transactions').select('currency').in('status', ['completed', 'partially_refunded']).limit(1);
    expect(found.error).toBeNull();
    expect(found.data).toHaveLength(1);
  });
});

describe('the other columns stay with the server', () => {
  it.each(['refund_reason', 'refunded_by', 'cancel_note', 'transfer_details', 'participants_mail_retry_at', '*'])('a buyer cannot select %s', async column => {
    const found = await buyer.client.from('payment_transactions').select(column).eq('id', paid.id);
    expect(found.error?.code).toBe('42501');
  });
});

describe('Realtime', () => {
  it('publishes inserts only when orders are the only published table', () => {
    expect(sql(`SELECT count(*) FROM pg_publication_tables WHERE pubname='supabase_realtime';`)).toBe('1');
    expect(sql(`SELECT concat(pubinsert,pubupdate,pubdelete,pubtruncate) FROM pg_publication WHERE pubname='supabase_realtime';`)).toBe('tfff');
  });

  it('tells the panel about a new order and nothing about a deleted one', async () => {
    const events: Array<{ eventType: string; new: Record<string, unknown>; old: Record<string, unknown> }> = [];
    const channel = admin.client.channel(`rows-${paid.id}`);
    await new Promise<void>((resolve, reject) => channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_transactions' }, event => { events.push(event as never); })
      .on('system', {}, message => { if (message.extension === 'postgres_changes' && message.status === 'ok') resolve(); })
      .subscribe((status, error) => { if (status === 'CHANNEL_ERROR') reject(error); }));
    const seen = (id: string) => events.filter(e => (e.new?.id ?? e.old?.id) === id).map(e => e.eventType);
    const gone = order(item, buyer);
    await expect.poll(() => seen(gone.id), { timeout: 15000 }).toContain('INSERT');
    expect(events.find(e => e.new.id === gone.id)!.new).toMatchObject({ status: 'completed', amount: 12300, currency: 'PLN' });
    await db.from('payment_transactions').delete().eq('id', gone.id);
    const after = order(item, buyer);
    await expect.poll(() => seen(after.id), { timeout: 15000 }).toContain('INSERT');
    expect(seen(gone.id)).toEqual(['INSERT']);
    await admin.client.removeChannel(channel);
  }, 45000);
});
