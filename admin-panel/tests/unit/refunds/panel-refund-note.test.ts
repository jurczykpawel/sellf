/** A refund from the Payments dialog stores the seller's note as the order's refund reason.
 * @see src/lib/actions/payment.ts
 */
import { beforeEach, expect, it, vi } from 'vitest';

const issueRefund = vi.hoisted(() => vi.fn());
vi.mock('@/lib/refunds/issue', async original => ({ ...await original<typeof import('@/lib/refunds/issue')>(), issueRefund }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) => fn({ user: { id: 'admin-1' }, dataClient: {} }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
import { processRefund } from '@/lib/actions/payment';

beforeEach(() => {
  issueRefund.mockReset();
  issueRefund.mockResolvedValue({ ok: true, method: 'stripe', refund: { id: 're_1', amount: 100 }, paymentStatus: 'partially_refunded', recorded: true });
});

it('passes the trimmed note next to the reason code', async () => {
  await processRefund({ transactionId: 'tx', amount: 100, reason: 'requested_by_customer', note: '  Agreed by phone  ' });
  expect(issueRefund).toHaveBeenCalledWith(expect.objectContaining({ reason: 'requested_by_customer', note: 'Agreed by phone' }));
});

it('stores the reason code when the note is empty', async () => {
  await processRefund({ transactionId: 'tx', amount: 100, reason: 'duplicate', note: '   ' });
  expect(issueRefund).toHaveBeenCalledWith(expect.objectContaining({ reason: 'duplicate', note: null }));
});

it('refuses a note longer than the refund reason column holds (1000 characters)', async () => {
  const result = await processRefund({ transactionId: 'tx', amount: 100, reason: 'duplicate', note: 'x'.repeat(1001) });
  expect(issueRefund).not.toHaveBeenCalled();
  expect(result.success).toBe(false);
});
