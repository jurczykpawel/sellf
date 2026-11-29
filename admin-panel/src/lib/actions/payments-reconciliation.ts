'use server';

/**
 * Paid Stripe payments waiting for the administrator's decision (deleted product, or an order not saved as priced).
 * @see src/lib/stripe/payment-reconciliation.ts
 */
import { withAdminClient } from '@/lib/actions/admin-auth';
import { listPaymentsNeedingReconciliation } from '@/lib/stripe/payment-reconciliation';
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
