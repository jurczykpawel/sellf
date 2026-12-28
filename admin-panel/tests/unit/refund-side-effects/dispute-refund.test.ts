import { account, deliver, fakeStripe, product, sql } from '../refund-state/shop';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { WebhookService } from '@/lib/services/webhook-service';

afterEach(() => { vi.restoreAllMocks(); });

it.each([true, false].flatMap(guest => [true, false].map(inquiry => ({ guest, inquiry }))))(
  'full refund access events guest=$guest inquiry=$inquiry', async ({ guest, inquiry }) => {
    const stripe = fakeStripe();
    const id = randomUUID(), pid = product('Inquiry'), pi = 'pi_' + id.replaceAll('-', '');
    const email = id + '@example.com', user = guest ? null : await account(email);
    const trigger = vi.spyOn(WebhookService, 'trigger');
    stripe.pay(pi);
    try {
      sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,payment_provider,paid_at)
        VALUES('${id}','${pid}',${user ? `'${user}'` : 'NULL'},'${email}','${pi}','${pi}',10000,'PLN','completed','stripe',now());
        ${user ? `BEGIN; SELECT set_config('sellf.paid_order','${id}',true);
          SELECT public.grant_product_and_bundle_components('${user}','${pid}',NULL,'${id}'); COMMIT;`
          : `INSERT INTO public.guest_purchases(product_id,customer_email,transaction_amount,session_id,transaction_id)
            VALUES('${pid}','${email}',10000,'${pi}','${id}');`}`);
      function events() {
        const captured = sql(`SELECT event_type FROM public.business_events WHERE product_id='${pid}'
          AND event_type LIKE 'access.%' ORDER BY created_at;`).split('\n').filter(Boolean);
        const direct = trigger.mock.calls.filter(([name,,,productId]) => (Array.isArray(productId) ? productId.includes(pid) : productId === pid) && name.startsWith('access.'));
        return [...captured, ...direct.map(([name]) => name)];
      }
      const expected = guest ? [] : ['access.granted'];
      expect(events()).toEqual(expected);
      if (inquiry) {
        for (const status of ['warning_needs_response', 'warning_closed']) {
          const object = { id: 'dp_' + pi, object: 'dispute', charge: 'ch_' + pi, payment_intent: pi, status,
            amount: 10000, currency: 'pln', reason: 'fraudulent', created: Math.floor(Date.now()/1000)-5 };
          stripe.state.disputes.set(object.id, object);
          expect(await deliver(status === 'warning_closed' ? 'charge.dispute.closed' : 'charge.dispute.created', object)).toBe(200);
          expected.push('access.updated');
          expect(events()).toEqual(expected);
        }
      }
      if (!guest) expected.push('access.revoked');
      stripe.refund(pi, 10000);
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(await deliver('charge.refunded', stripe.charge(pi))).toBe(200);
        expect(events()).toEqual(expected);
      }
      expect(sql(`SELECT status FROM public.payment_transactions WHERE id='${id}';`)).toBe('refunded');
      expect(sql(`SELECT count(*) FROM public.guest_purchases WHERE transaction_id='${id}';`)).toBe('0');
    } finally {
      if (user) sql(`DELETE FROM public.payment_transactions WHERE id='${id}'; DELETE FROM auth.users WHERE id='${user}';`);
    }
  }, 30000);
