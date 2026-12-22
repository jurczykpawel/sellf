/**
 * Transfer decisions from the admin panel go through API v1, not a server action: Next runs a page's server actions
 * one at a time, so a decision sent as an action waits behind every detail read the payment dialog has started, and
 * on a busy server the seller's click hangs (gate 48554757675). Same operations as POST /api/v1/payments/:id/<action>.
 * @see app/api/v1/payments/[id]/mark-paid/route.ts, lib/orders/bank-transfer-admin.ts
 */
import { ApiError, api } from '@/lib/api/client';

export type BankTransferDecision = 'mark-paid' | 'cancel' | 'invoice-issued';
export interface BankTransferDecisionResult { success: boolean; code?: string; errorCode?: 'UNAUTHORIZED' }

export async function decideBankTransfer(id: string, body: { action: BankTransferDecision } & Record<string, unknown>): Promise<BankTransferDecisionResult> {
  const { action, ...fields } = body;
  try {
    await api.postCustom(`payments/${id}/${action}`, fields);
    return { success: true };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === 'SESSION_EXPIRED') return { success: false, errorCode: 'UNAUTHORIZED' };
    return { success: false, code: error.details?.code?.[0] };
  }
}
