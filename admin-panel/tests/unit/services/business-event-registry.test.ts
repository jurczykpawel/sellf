/** Registered transition samples contain the fields an integration needs to act. */
import { expect, it } from 'vitest';
import { WEBHOOK_EVENTS } from '@/types/webhooks';
import { validateEventTypes } from '@/lib/validations/webhook';
import { WEBHOOK_MOCK_PAYLOADS } from '@/lib/webhooks/mock-payloads';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

it.each(['order.abandoned', 'access.granted', 'access.updated', 'access.revoked', 'access.expired', 'seats.held', 'seats.confirmed', 'seats.released'])('registers %s with usable actor, state and identity fields', event => {
  expect(WEBHOOK_EVENTS.some(entry => entry.value === event)).toBe(true);
  expect(validateEventTypes([event]).valid).toBe(true);
  const data = WEBHOOK_MOCK_PAYLOADS[event];
  expect(data.actor.type).toBe('system'); expect(data.reason).toEqual(expect.any(String));
  if (event.startsWith('access.')) expect(data.access).toMatchObject({ id: expect.any(String), statusBefore: expect.any(String), statusAfter: expect.any(String), grantedAt: expect.any(String), expiresAt: expect.any(String) });
  else if (event.startsWith('seats.')) expect(data.reservation).toMatchObject({ id: expect.any(String), sessionId: expect.any(String), tierId: expect.any(String), quantity: 2, statusAfter: event.split('.')[1] });
  else expect(data).toMatchObject({ amountUnit: 'minor', order: { orderId: expect.any(String), orderNumber: expect.any(Number), statusBefore: 'pending', statusAfter: 'abandoned', taxSnapshotStatus: 'unavailable' } });
  for (const messages of [en, pl]) expect(JSON.stringify(messages).match(new RegExp(`"${event.replace('.', '_')}":`, 'g'))).toHaveLength(2);
});

it.each(['invoicing.issued', 'invoicing.failed', 'invoicing.corrected', 'commission.accrued', 'commission.reversed', 'payout.reserved', 'payout.paid', 'payout.cancelled',
  'refund.requested', 'refund.request_approved', 'refund.request_rejected', 'refund.request_cancelled', 'product.created', 'product.updated', 'product.deleted', 'product.published', 'product.unpublished', 'product.price_changed', 'product.sold_out'])('registers %s for subscription, preview and translation', event => {
  expect(WEBHOOK_EVENTS.some(entry => entry.value === event)).toBe(true);
  expect(validateEventTypes([event]).valid).toBe(true);
  const data = WEBHOOK_MOCK_PAYLOADS[event];
  expect(data).toMatchObject({ actor: { type: 'system' }, occurredAt: expect.any(String) });
  const family = event.split('.')[0];
  const subject = { invoicing: 'invoice', commission: 'commission', payout: 'payout', refund: 'refundRequest', product: 'product' }[family]!;
  expect(data[subject]).toEqual(expect.any(Object));
  if (family !== 'product') expect(data.amountUnit).toBe('minor');
  for (const messages of [en, pl]) expect(JSON.stringify(messages).match(new RegExp(`"${event.replace('.', '_')}":`, 'g'))).toHaveLength(2);
});

it('registers import.completed with a payload a receiver can act on alone', () => {
  expect(WEBHOOK_EVENTS.some(entry => entry.value === 'import.completed')).toBe(true);
  expect(validateEventTypes(['import.completed']).valid).toBe(true);
  const data = WEBHOOK_MOCK_PAYLOADS['import.completed'];
  expect(data).toMatchObject({
    amountUnit: 'minor', actor: { type: 'user', id: expect.any(String) }, occurredAt: expect.any(String), product: null,
    import: {
      id: expect.any(String), sourceSystem: expect.any(String), label: expect.any(String), status: 'completed', createdAt: expect.any(String), completedAt: expect.any(String),
      counts: { customer: expect.any(Object), order: expect.any(Object), access: expect.any(Object) }, unidentified: 0,
      totals: [{ currency: 'PLN', orders: expect.any(Number), amount: expect.any(Number), refunded: expect.any(Number) }],
      placedFrom: expect.any(String), placedTo: expect.any(String),
    },
  });
  for (const messages of [en, pl]) expect(JSON.stringify(messages).match(/"import_completed":/g)).toHaveLength(2);
});
