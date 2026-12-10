/** Transfer decisions go to API v1, outside Next's one-at-a-time server action queue. @see src/lib/orders/bank-transfer-client.ts */
import { afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/api/client')>()), api: { postCustom: h.post } }));
import { ApiError } from '@/lib/api/client';
import { decideBankTransfer } from '@/lib/orders/bank-transfer-client';

const id = '10000000-0000-4000-8000-000000000001';
afterEach(() => h.post.mockReset());

it('posts each decision to its API v1 operation without the action field', async () => {
  h.post.mockResolvedValue({});
  await expect(decideBankTransfer(id, { action: 'mark-paid', amount: 3000, paidAt: '2026-12-10T00:00:00.000Z' })).resolves.toEqual({ success: true });
  await decideBankTransfer(id, { action: 'cancel', reason: 'Duplicate' });
  await decideBankTransfer(id, { action: 'invoice-issued' });
  expect(h.post.mock.calls).toEqual([
    [`payments/${id}/mark-paid`, { amount: 3000, paidAt: '2026-12-10T00:00:00.000Z' }],
    [`payments/${id}/cancel`, { reason: 'Duplicate' }],
    [`payments/${id}/invoice-issued`, {}],
  ]);
});

it('passes the refusal code and reports a lost session', async () => {
  h.post.mockRejectedValueOnce(new ApiError('CONFLICT', 'Over the limit', 409, { code: ['oversold_confirmation_required'] }));
  await expect(decideBankTransfer(id, { action: 'mark-paid' })).resolves.toEqual({ success: false, code: 'oversold_confirmation_required' });
  h.post.mockRejectedValueOnce(new ApiError('VALIDATION_ERROR', 'Invalid', 400));
  await expect(decideBankTransfer(id, { action: 'cancel' })).resolves.toEqual({ success: false, code: undefined });
  h.post.mockRejectedValueOnce(new ApiError('SESSION_EXPIRED', 'Session expired', 401));
  await expect(decideBankTransfer(id, { action: 'cancel' })).resolves.toEqual({ success: false, errorCode: 'UNAUTHORIZED' });
});
