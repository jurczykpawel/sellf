/**
 * The Purchase event sent from the buyer's page carries the data of the stored order and leaves the
 * server once per order; the Meta cookies it forwards have Meta's format.
 */
import { describe, expect, it } from 'vitest';
import { marketing, order, outgoing, purchase, send, toGtm, toMeta } from './shop';

describe('Purchase from the browser', () => {
  it('takes amount, currency, product and event id from the order', async () => {
    const { id, productId } = await order();
    const response = await send(purchase(id, { value: 99999, currency: 'USD', content_ids: ['other'], content_name: 'other' }));
    expect(response.status).toBe(200);
    expect(toMeta()[0]).toMatchObject({ event_id: `purchase_${id}`, custom_data: { value: 49, currency: 'PLN', content_ids: [productId], content_name: 'Outgoing' } });
    expect(toGtm()[0].query.get('epn.value')).toBe('49');
    expect(toGtm()[0].query.get('cu')).toBe('PLN');
  });

  it('keeps a zero-decimal amount as it is', async () => {
    const { id } = await order(500, 'JPY');
    await send(purchase(id));
    expect(toMeta()[0].custom_data).toMatchObject({ value: 500, currency: 'JPY' });
  });

  it('skips a second Purchase of the same order', async () => {
    const { id } = await order();
    await send(purchase(id));
    const again = await send(purchase(id, { event_id: 'other' }));
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ skipped: true, reason: 'duplicate_order' });
    expect(toMeta()).toHaveLength(1);
    expect(toGtm()).toHaveLength(1);
  });

  it('accepts the next attempt when the first one reached no destination', async () => {
    const { id } = await order();
    const { db } = await import('./shop');
    await db.from('integrations_config').update({ gtm_ss_enabled: false }).eq('id', 1);
    outgoing.metaStatus = 500;
    expect((await send(purchase(id))).status).toBe(500);
    outgoing.metaStatus = 200;
    expect(await (await send(purchase(id))).json()).toMatchObject({ success: true });
    expect(toMeta()).toHaveLength(2);
  });
});

describe('Meta cookies', () => {
  const view = { event_name: 'ViewContent', event_id: 'v1', has_consent: true };

  it('forwards values in the Meta format', async () => {
    await send(view, { cookie: `${marketing}; _fbp=fb.1.1700000000000.123456; _fbc=fb.1.1700000000000.AbC_d-e` });
    expect(toMeta()[0].user_data).toMatchObject({ fbp: 'fb.1.1700000000000.123456', fbc: 'fb.1.1700000000000.AbC_d-e' });
  });

  it('sends the event without any other value', async () => {
    const { id } = await order();
    await send(purchase(id), { cookie: `${marketing}; _fbp=x%3B%20FPID%3Dchosen; _fbc=abc` });
    expect(toMeta()[0].user_data).not.toHaveProperty('fbp');
    expect(toMeta()[0].user_data).not.toHaveProperty('fbc');
    expect(toGtm()[0].cookie).toBeUndefined();
  });
});
