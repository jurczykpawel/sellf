/**
 * Shared check of the hourly refund limits for the admin route (an admin's session: the panel
 * limit, 50) and /api/v1 (API key: 10). Only a refund that is made takes a slot: a replay, a 400
 * and a 409 do not, and the request after the last allowed refund gets 429 with Retry-After.
 *
 * Refunds are recorded refunds of a bank-transfer order (no Stripe call), so these real refunds
 * are cheap and need no Stripe test objects; issueRefund takes the slot on that path exactly as
 * before a Stripe refund.
 *
 * @see src/lib/refunds/issue.ts (refusedByLimit)
 * @see tests/rate-limiting.spec.ts, tests/rate-limiting-v1.spec.ts
 */

import { expect } from '@playwright/test';
import type { APIResponse } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';

export const REFUND_LIMIT = 10;
export const PANEL_REFUND_LIMIT = 50;
const ORDER_AMOUNT = 100_000;
const STEP = 100;

export interface RefundCall {
  transactionId: string;
  amount: number;
  key: string;
  /** false = the seller has not confirmed sending the money back (refused with 400). */
  confirmed?: boolean;
}

/** Limits count in fixed windows aligned to the epoch; start a burst early in a window. */
export async function waitForFreshWindow(windowMinutes: number, marginSeconds = 25): Promise<void> {
  const windowMs = windowMinutes * 60_000;
  const remaining = windowMs - (Date.now() % windowMs);
  if (remaining < marginSeconds * 1000) await new Promise(resolve => setTimeout(resolve, remaining + 1000));
}

/** Runs the scenario; `refund` sends one refund request, `isReplay` reads the replay flag of a 200 body. */
export async function expectRefundLimitCountsOnlyRefundsMade(
  db: SupabaseClient,
  refund: (call: RefundCall) => Promise<APIResponse>,
  isReplay: (body: Record<string, unknown>) => boolean,
  limit = REFUND_LIMIT,
): Promise<APIResponse> {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { data: order, error } = await db.from('payment_transactions').insert({
    customer_email: `refund-limit-${unique}@example.com`, amount: ORDER_AMOUNT, currency: 'PLN', status: 'completed',
    payment_provider: 'bank_transfer', pricing_snapshot_version: 1, paid_at: new Date().toISOString(),
  }).select('id').single();
  expect(error).toBeNull();
  const transactionId = order!.id as string;
  const key = (n: number) => `refund-limit-${unique}-${n}`;
  const send = (amount: number, n: number, confirmed = true) => refund({ transactionId, amount, key: key(n), confirmed });

  try {
    await waitForFreshWindow(60);
    expect((await send(STEP, 1)).status()).toBe(200);

    // None of these makes a refund, so none takes a slot.
    for (let i = 0; i < 3; i++) {
      const replay = await send(STEP, 1);
      expect(replay.status()).toBe(200);
      expect(isReplay(await replay.json())).toBe(true);
      expect((await send(ORDER_AMOUNT, 100 + i)).status()).toBe(400); // exceeds what is left
      expect((await send(STEP, 200 + i, false)).status()).toBe(400); // transfer not confirmed
      expect((await send(STEP * 2, 1)).status()).toBe(409); // same key, other amount
    }

    for (let n = 2; n <= limit; n++) expect((await send(STEP, n)).status(), `refund ${n}`).toBe(200);

    const limited = await send(STEP, limit + 1);
    expect(limited.status()).toBe(429);
    const retryAfter = Number(limited.headers()['retry-after']);
    expect(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 3600, `Retry-After ${retryAfter}`).toBe(true);

    // A repeat of a refund already made is still answered over the limit.
    const replay = await send(STEP, 1);
    expect(replay.status()).toBe(200);
    expect(isReplay(await replay.json())).toBe(true);

    const { count } = await db.from('transfer_refunds').select('id', { count: 'exact', head: true }).eq('transaction_id', transactionId);
    expect(count).toBe(limit);
    return limited;
  } finally {
    await db.from('payment_transactions').delete().eq('id', transactionId);
  }
}
