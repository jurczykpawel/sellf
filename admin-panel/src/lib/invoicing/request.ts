import { recordAuditEntry } from '@/lib/audit/audit-entry';
import { issueInvoiceForTransaction } from '@/lib/invoicing/service';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ManualIssueResult } from '@/lib/invoicing/service';

/** The provider acts outside our transaction. Record intent before calling it and retain failed requests. */
export async function requestInvoice(client: SupabaseClient, actor: string, transactionId: string, apiKeyId?: string): Promise<ManualIssueResult> {
  const entry = { table_name: 'invoices', operation: 'UPDATE' as const, performed_by: actor };
  const values = { transaction_id: transactionId, ...(apiKeyId ? { api_key_id: apiKeyId } : {}) };
  const audit = await recordAuditEntry(client, { ...entry, new_values: { ...values, action: 'issue_requested' } });
  if (!audit.ok) return { success: false, reason: 'audit', error: 'Invoice not updated' };
  const result = await issueInvoiceForTransaction(transactionId, { client, manual: true });
  if (result?.success) return result;
  const outcome = await recordAuditEntry(client, { ...entry, new_values: { ...values, action: 'issue_failed', request_audit_id: audit.id } });
  if (!outcome.ok) console.error('[requestInvoice] Outcome entry refused:', outcome.error);
  return result ?? { success: false, reason: 'busy' };
}
