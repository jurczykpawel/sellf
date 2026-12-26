/** What the receiver gets: full values with the endpoint's headers, on every attempt. */
import { randomUUID } from 'node:crypto';
import { deliveries, endpoint, retry, tag } from './shop';
import { expect, it } from 'vitest';
import { WebhookService } from '@/lib/services/webhook-service';

const link = `https://shop.example/pl/order/1/transfer?token=${tag()}`;
const purchase = () => ({ customer: { email: `b-${tag()}@example.com`, locale: 'pl' }, product: { name: 'Kurs' },
  order: { orderId: randomUUID(), payUrl: link }, buyerMail: { event_online_url: `https://meet.example/${tag()}` } });

it('sends the same bytes with the seller headers on the first attempt and on a retry', async () => {
  const hook = await endpoint(['order.placed'], { custom_payload_fields: { kurs: '{{product.name}}', info: 'Zapłać: {{order.payUrl}}' } },
    { Authorization: 'Bearer crm', 'X-Team': 'sales' });
  const data = purchase();
  await WebhookService.trigger('order.placed', data);
  const [row] = await deliveries(hook.id);
  await retry(row.id);
  await retry(row.id);
  await retry(row.id);
  const { requests } = hook.receiver;
  expect(requests).toHaveLength(4);
  for (const request of requests) {
    expect(request.raw).toBe(requests[0].raw);
    expect(request.headers.authorization).toBe('Bearer crm');
    expect(request.headers['x-team']).toBe('sales');
  }
  expect(JSON.parse(requests[3].raw)).toMatchObject({ kurs: 'Kurs', info: `Zapłać: ${link}`, data: { order: { payUrl: link }, buyerMail: data.buyerMail } });
});
