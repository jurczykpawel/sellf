/**
 * Marking a bank transfer as paid names why it was refused: the order state first, then the amount,
 * each as a code the panel and API v1 translate (not a sentence in details.code).
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (admin_bank_transfer_order)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const admin = 'e3930000-0000-4000-a000-000000000001';
const order = 'e3930000-0000-4000-a000-000000000002';

function refusal(status: string, amount: number): string {
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${admin}','w393a-admin@example.com',now());
    INSERT INTO public.admin_users(user_id) VALUES('${admin}') ON CONFLICT DO NOTHING;
    INSERT INTO public.payment_transactions(id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version,created_at)
      VALUES('${order}','w393a-buyer@example.com',5000,'PLN','awaiting_payment','bank_transfer',1,now()-interval '1 day');
    UPDATE public.payment_transactions SET status='${status}' WHERE id='${order}';
    SELECT public.admin_bank_transfer_order('${order}','mark-paid',${amount},now()-interval '1 hour',NULL,'${admin}')->>'error';
    ROLLBACK;`;
  const out = execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-tA'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  return out.split('\n').map((line) => line.trim()).filter((line) => line && !/^(BEGIN|SET|INSERT|UPDATE|ROLLBACK)/.test(line)).pop() ?? '';
}

describe('marking a transfer as paid @J180', () => {
  it('refuses a wrong amount on an order awaiting payment with amount_mismatch', () => {
    expect(refusal('awaiting_payment', 4000)).toBe('amount_mismatch');
  });

  it('refuses an order that no longer awaits payment by its state, whatever the amount', () => {
    expect(refusal('refunded', 5000)).toBe('order_not_awaiting_payment');
    expect(refusal('refunded', 4000)).toBe('order_not_awaiting_payment');
  });
});
