/** A participant reminder that fails waits for its turn and does not hold back the others. */
import { describe, expect, it, vi } from 'vitest';
import { db, mail } from '../../helpers/shop-checkout';
import { item, profileOf, sql } from './shop';
import { runParticipantsReminders } from '@/lib/orders/participants-service';

const delivery = vi.hoisted(() => ({ full: true, sent: [] as string[] }));
vi.mock('@/lib/auth/magic-link/request', () => ({ sendTrustedMagicLink: async ({ email }: { email: string }) => {
  if (delivery.full && email.startsWith('full')) return { ok: false };
  delivery.sent.push(email); return { ok: true };
} }));
vi.mock('@/lib/services/webhook-service', () => ({ WebhookService: { trigger: async () => undefined } }));

const HOUR = 3_600_000;

describe('participant reminders', () => {
  it('reaches the next orders after a batch of failures, and retries a failed one 6 hours later, once', async () => {
    const course = await item({ checkout_profile: profileOf({ allow_later: true }) });
    const full = mail('full'), ok = mail('later');
    const order = (email: string, paid: string, count: number) => sql(`INSERT INTO public.payment_transactions(product_id,customer_email,session_id,amount,currency,status,payment_provider,paid_at)
      SELECT '${course.id}','${email}','cs_test_'||replace(gen_random_uuid()::text,'-',''),10000,'PLN','completed','stripe','${paid}' FROM generate_series(1,${count});`);
    // Older than any order another test leaves, so they head the queue.
    order(full, '2001-01-01', 50);
    order(ok, '2001-01-02', 1);
    const now = Date.now();
    expect(await runParticipantsReminders(db as never, new Date(now))).toEqual({ processed: 0, errors: 50 });
    await runParticipantsReminders(db as never, new Date(now + 60_000));
    expect(delivery.sent).toContain(ok);
    delivery.full = false;
    await runParticipantsReminders(db as never, new Date(now + 5 * HOUR));
    expect(delivery.sent).not.toContain(full);
    await runParticipantsReminders(db as never, new Date(now + 7 * HOUR));
    await runParticipantsReminders(db as never, new Date(now + 14 * HOUR));
    expect(delivery.sent.filter(email => email === full)).toHaveLength(50);
    expect(Number(sql(`SELECT count(participants_mail_retry_at) FROM public.payment_transactions WHERE product_id='${course.id}';`))).toBe(0);
  });
});
