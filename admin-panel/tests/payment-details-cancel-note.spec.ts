/**
 * A cancelled transfer order's details name why the administrator cancelled it, not only who did.
 * @see src/components/admin/BankTransferSection.tsx
 */
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { loginAsAdmin, supabaseAdmin as db } from './helpers/admin-auth';

test('the details of a cancelled transfer order show the cancellation reason @J182', async ({ page }) => {
  const email = `cancel-note-${randomUUID().slice(0, 8)}@example.com`;
  const note = 'Kupujący zrezygnował telefonicznie';
  const { data: order, error } = await db.from('payment_transactions').insert({ customer_email: email, amount: 4700, currency: 'PLN', status: 'awaiting_payment',
    payment_provider: 'bank_transfer', pricing_snapshot_version: 1 }).select('id').single();
  expect(error).toBeNull();
  try {
    expect((await db.from('payment_transactions').update({ status: 'cancelled', cancel_reason: 'admin', cancel_note: note }).eq('id', order!.id)).error).toBeNull();
    await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
    await page.goto('/pl/dashboard/payments');
    await page.getByRole('row').filter({ hasText: email }).getByRole('button', { name: /szczegóły/i }).click();
    await expect(page.locator('[data-tour="unpaid-lifecycle"] li').filter({ hasText: 'Anulowane przez administratora' })).toContainText(note);
  } finally { expect((await db.from('payment_transactions').delete().eq('id', order!.id)).error).toBeNull(); }
});
