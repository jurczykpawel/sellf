/** A Stripe-live run that waits for webhook acknowledgements must say which event was not acknowledged and why (W454). */
import { describe, expect, it } from 'vitest';
import { describeUnacknowledged, unacknowledged } from '../helpers/webhook-ack-report';

const events = [{ type: 'checkout.session.completed', id: 'evt_csc' }, { type: 'payment_intent.succeeded', id: 'evt_pi' }];
const row = (at: number, line: string) => ({ at, line });

describe('stripe-live webhook acknowledgement report', () => {
  it('counts only a [200] POST line carrying the event id as an acknowledgement', () => {
    const listener = [row(1, '2026-12-17 08:55:07   --> checkout.session.completed [evt_csc]'), row(2, '2026-12-17 08:55:08  <--  [200] POST http://localhost:3777/api/webhooks/stripe [evt_csc]'),
      row(3, '2026-12-17 08:55:09  <--  [500] POST http://localhost:3777/api/webhooks/stripe [evt_pi]')];
    expect(unacknowledged(events, listener)).toEqual([events[1]]);
    expect(unacknowledged(events, [...listener, row(4, '<--  [200] POST http://localhost:3777/api/webhooks/stripe [evt_pi]')])).toEqual([]);
  });

  it('names the event, the status the listener saw and the server error line, without e-mail addresses or secrets', () => {
    const listener = [row(1000, '--> payment_intent.succeeded [evt_pi]'), row(1100, '<--  [500] POST http://localhost:3777/api/webhooks/stripe [evt_pi]')];
    const server = [row(1000, 'Received: payment_intent.succeeded (evt_pi)'),
      row(1050, "[Stripe Webhook] Error processing payment_intent.succeeded: deadlock detected for buyer@example.com whsec_abc123"),
      row(9000000, '[Stripe Webhook] Error processing charge.updated: unrelated, much later')];
    const text = describeUnacknowledged([events[1]], listener, server);
    expect(text).toContain('payment_intent.succeeded evt_pi');
    expect(text).toContain('[500]');
    expect(text).toContain('deadlock detected');
    expect(text).not.toContain('buyer@example.com');
    expect(text).not.toContain('whsec_abc123');
    expect(text).not.toContain('unrelated');
  });

  it('says so when the listener never printed the event and when the server never received it', () => {
    const text = describeUnacknowledged([events[0]], [row(1, 'Ready! You are using Stripe API Version')], []);
    expect(text).toMatch(/listener: no line mentions evt_csc/);
    expect(text).toMatch(/server: no line mentions evt_csc/);
    expect(text).toContain('listener lines in total: 1');
  });
});
