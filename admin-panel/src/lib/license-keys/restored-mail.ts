import type { SupabaseClient } from '@supabase/supabase-js';
import { mailOrderLicenses } from '@/lib/license-keys/license-mail';
import { purchaseEventMail } from '@/lib/events/mail';

type Order = { id: string; product_id: string; user_id: string | null; metadata: { locale?: string } | null };

export async function deliverRestoredKeys(db: SupabaseClient, transaction: Order, email: string,
  keys: { product_id: string | null; license_key: string }[]) {
  // Judged one by one: a key that ended meanwhile does not hold back the others.
  const checks = await Promise.all(keys.map(k => db.rpc('license_mail_is_current', { p_email: email, p_keys: [k.license_key] })));
  if (checks.some(check => check.error)) return false;
  const current = keys.filter((_, i) => checks[i].data);
  if (current.length) {
    const locale = transaction.metadata?.locale === 'pl' ? 'pl' : 'en';
    const mailData = await purchaseEventMail(email, transaction.product_id, undefined, undefined, locale,
      { allowPending: true, transactionId: transaction.id });
    const delivery = await mailOrderLicenses(db, { email, userId: transaction.user_id, locale, mailData,
      licenses: current.flatMap(k => k.product_id ? [{ productId: k.product_id, token: k.license_key }] : []) });
    if (delivery === 'failed') return false;
  }
  return true;
}

// Re-read the order at the deadline. Fulfillment and this check share the order receipt.
export async function retryRestoredOrder(db: SupabaseClient, id: string, email: string) {
  const { data: tx, error } = await db.from('payment_transactions')
    .select('id,product_id,user_id,metadata,customer_email,status,session_id,stripe_payment_intent_id,stripe_invoice_id')
    .eq('id', id).maybeSingle();
  if (error) return false;
  if (!tx || !['completed', 'partially_refunded'].includes(tx.status) || tx.customer_email?.trim().toLowerCase() !== email) return true;
  const refs = [id, tx.session_id, tx.stripe_payment_intent_id, tx.stripe_invoice_id].filter(Boolean);
  const keys = await db.from('issued_licenses').select('product_id,license_key').in('order_id', refs)
    .is('revoked_at', null).order('product_id');
  return !keys.error && deliverRestoredKeys(db, tx, email, keys.data);
}
