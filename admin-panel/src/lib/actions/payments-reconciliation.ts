'use server';

/**
 * Paid Stripe payments waiting for the administrator's decision (deleted product, or an order not saved as priced).
 * @see src/lib/stripe/payment-reconciliation.ts
 */
import { z } from 'zod';
import { withAdminClient } from '@/lib/actions/admin-auth';
import { listPaymentsNeedingReconciliation, markPaymentReconciliationResolved } from '@/lib/stripe/payment-reconciliation';
import type { ActionResponse } from '@/lib/actions/admin-auth';
import type { PaymentToReconcile } from '@/lib/stripe/payment-reconciliation';

export async function getPaymentsNeedingReconciliation(): Promise<ActionResponse<PaymentToReconcile[]>> {
  return withAdminClient(async ({ dataClient }) => {
    try {
      return { success: true, data: await listPaymentsNeedingReconciliation(dataClient as never) };
    } catch (error) {
      console.error('[getPaymentsNeedingReconciliation] Read failed:', error instanceof Error ? error.message : 'Unknown error');
      return { success: false, error: 'Unable to load payments' };
    }
  });
}

/** The administrator decided an awaiting payment: it leaves the list, the record keeps who decided and when. */
export async function resolvePaymentReconciliation(id: string): Promise<ActionResponse> {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) return { success: false, error: 'Invalid payment' };
  return withAdminClient(async ({ dataClient, user }) => {
    try {
      if (!await markPaymentReconciliationResolved(dataClient as never, parsed.data, user.id)) return { success: false, error: 'Payment not found' };
      return { success: true };
    } catch (error) {
      console.error('[resolvePaymentReconciliation] Update failed:', error instanceof Error ? error.message : 'Unknown error');
      return { success: false, error: 'Unable to update payment' };
    }
  }, { mutating: true });
}
