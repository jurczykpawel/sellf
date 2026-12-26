/** An automatic invoice keeps an event seat until the payment term, not for ever. */
import { elapse, h, invoice, job, operate, order, place, product, seats, session, signIn, sql } from './kit';
import { db, mail } from '../../helpers/shop-checkout';
import { WebhookService } from '@/lib/services/webhook-service';
import { describe, expect, it, vi } from 'vitest';

async function invoiced(capacity = 1) {
  const event = await session(capacity);
  h.autoInvoice = true;
  const placed = await place({ ...event, email: mail('seat') });
  expect(placed.status).toBe(200);
  expect(await invoice(placed.id)).toMatchObject({ status: 'issued' });
  return { ...event, id: placed.id };
}
const DAY = 86400_000;
const inDays = (iso: string | null) => Math.round((Date.parse(iso!) - Date.now()) / DAY);

describe('seat of an invoiced, unpaid transfer order', () => {
  it('is held until the payment term, which the buyer and integrations are told', async () => {
    const sent = vi.spyOn(WebhookService, 'trigger');
    const made = await invoiced();
    const tx = await order(made.id);
    expect(tx.release_at).toBe(tx.payment_due_at);
    expect(tx.invoice_hold_at).not.toBeNull();
    const event = sent.mock.calls.find(([name, payload]) => name === 'order.invoice_issued' && (payload as { order: { orderId: string } }).order.orderId === made.id);
    expect((event?.[1] as { order: Record<string, unknown> }).order).toMatchObject({ reservation: 'timed', releaseAt: tx.release_at, paymentDeadline: tx.release_at });
    sent.mockRestore();
    elapse(made.id, 13);
    await job();
    expect((await order(made.id)).status).toBe('awaiting_payment');
  });

  it('is freed after the term: order cancelled, invoice to be corrected, seat on sale again', async () => {
    const sent = vi.spyOn(WebhookService, 'trigger');
    const made = await invoiced();
    elapse(made.id, 15);
    await job();
    expect(await order(made.id)).toMatchObject({ status: 'cancelled', cancel_reason: 'payment_window_expired' });
    expect(seats(made.id)).toBe('released');
    expect(sent.mock.calls.some(([name, payload]) => name === 'order.cancelled' && (payload as { order: { orderId: string } }).order.orderId === made.id)).toBe(true);
    sent.mockRestore();
    expect((await place({ productId: made.productId, sessionId: made.sessionId, email: mail('next') })).status).toBe(200);
  });

  it('is freed also when returning the coupons fails, and the job reports that error', async () => {
    const made = await invoiced();
    elapse(made.id, 15);
    const broken = { from: db.from.bind(db), rpc: (name: string, args: never) => name === 'release_overdue_transfer_coupons'
      ? Promise.resolve({ data: null, error: { message: 'unavailable' } }) : db.rpc(name, args) };
    const { runTransferJob } = await import('@/lib/orders/bank-transfer-service');
    expect((await runTransferJob(broken as never, 'transfer-reservations')).errors).toBe(1);
    expect((await order(made.id)).status).toBe('cancelled');
  });

  it('release tells the caller that the invoice needs a correction', async () => {
    const made = await invoiced();
    elapse(made.id, 15);
    const { data } = await db.rpc('release_unpaid_transfer', { p_id: made.id, p_now: new Date().toISOString() }).throwOnError();
    expect(data).toMatchObject({ released: true, invoice_correction_required: true });
  });

  it('a transfer declared on the last day keeps the seat for the declared hours', async () => {
    const made = await invoiced();
    elapse(made.id, 14 - 1 / 24);
    await db.rpc('declare_transfer', { p_id: made.id, p_note: '', p_now: new Date().toISOString() }).throwOnError();
    expect(inDays((await order(made.id)).release_at)).toBe(3);
  });

  it('an invoice still being issued holds the cancellation back', async () => {
    const made = await invoiced();
    sql(`UPDATE public.invoices SET status='issuing' WHERE transaction_id='${made.id}';`);
    elapse(made.id, 15);
    await job();
    expect((await order(made.id)).status).toBe('awaiting_payment');
  });

  it('stays without a term when the seller marked the invoice by hand', async () => {
    const event = await session(), placed = await place({ ...event, email: mail('hand') });
    expect(await operate(placed.id, { action: 'invoice-issued' })).toMatchObject({ success: true });
    expect((await order(placed.id)).release_at).toBeNull();
  });

  it('a regular product gets no term from its invoice', async () => {
    const course = await product(), email = mail('regular');
    await signIn(email);
    h.autoInvoice = true;
    const placed = await place({ productId: course.id, email });
    expect(await order(placed.id)).toMatchObject({ release_at: null });
    expect((await order(placed.id)).invoice_hold_at).not.toBeNull();
  });
});
