/**
 * Bank transfer paths that mail the buyer or start a payment act only on bank transfer orders: an order paid
 * outside Sellf (history import) gets no transfer mail, no online payment link and no late-transfer acceptance.
 * @see src/lib/orders/transfer-mail.ts, src/lib/orders/quick-pay.ts, src/lib/orders/late-transfer-preview.ts
 */
import { describe, expect, it, vi } from 'vitest';
const magicLink = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/request', () => ({ sendTrustedMagicLink: magicLink }));
import { sendOrderNotice } from '@/lib/orders/transfer-mail';
import { quoteOrderPayment } from '@/lib/orders/quick-pay';
import { previewLateTransfer } from '@/lib/orders/late-transfer-preview';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

const imported = { id: 'e4140000-0000-4000-a000-0000000000a1', payment_provider: 'import', status: 'completed', amount: 19900, currency: 'PLN',
  product_id: 'product', coupon_id: null, customer_email: 'imported@example.com', fulfillment_pending: false, metadata: {} };
/** Every table read answers with the imported order (or nothing for the other tables). */
function db(order: Record<string, unknown>) {
  const chain = (table: string): unknown => {
    const result = Promise.resolve({ data: table === 'payment_transactions' ? order : null, error: null });
    return new Proxy(result, { get: (target, name) => name in target ? Reflect.get(target, name).bind(target) : () => chain(table) });
  };
  return { from: vi.fn((table: string) => chain(table)), rpc: vi.fn() } as unknown as SupabaseClient<Database>;
}

describe('transfer paths for an order paid outside Sellf', () => {
  it.each(['placed', 'paid', 'reminder', 'cancelled'] as const)('sends no %s mail', async notice => {
    expect(await sendOrderNotice(db({ ...imported, status: notice === 'cancelled' ? 'cancelled' : notice === 'paid' ? 'completed' : 'awaiting_payment' }), imported.id, notice))
      .toEqual({ sent: false, outcome: 'skipped' });
    expect(magicLink).not.toHaveBeenCalled();
  });

  it('offers no online payment', () => {
    expect(quoteOrderPayment({ ...imported, status: 'awaiting_payment' })).toEqual({ mode: 'unavailable', reason: 'not_payable' });
  });

  it('offers no late transfer acceptance', async () => {
    expect(await previewLateTransfer(db({ ...imported, status: 'cancelled' }), imported.id, new Date())).toBeNull();
  });
});
