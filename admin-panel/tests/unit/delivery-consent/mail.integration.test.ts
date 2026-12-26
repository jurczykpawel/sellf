/** One confirmation mail per order, against the real database; the mailer itself is replaced. */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn(), policy: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/magic-link/request', () => ({ sendTrustedMagicLink: mocks.send }));
vi.mock('@/lib/auth/magic-link/buyer-email-policy', () => ({ readBuyerEmailPolicy: mocks.policy }));
import { mailDeliveryConsent } from '@/lib/orders/delivery-consent-mail';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = Date.now();
const record = { required: true, locale: 'pl', acceptedAt: '2026-12-25T10:42:00.000Z',
  items: [{ text: 'Od razu', version: 'abc', productIds: ['p'], productNames: ['TakeOS', 'Pakiet'] }] };
const orders: string[] = [];
let productId = '';

async function order(consent: unknown = record) {
  const { data, error } = await db.from('payment_transactions').insert({
    product_id: productId, session_id: `cs_test_consent${run}${orders.length}`, customer_email: `anna-${run}@example.com`,
    amount: 100, currency: 'PLN', status: 'completed', metadata: { delivery_consent: consent },
  }).select('id, customer_email, metadata, delivery_consent, session_id').single();
  if (error) throw new Error(error.message);
  orders.push(data.id);
  return data;
}

beforeAll(async () => {
  const { data, error } = await db.from('products').insert({ name: `Consent ${run}`, slug: `consent-mail-${run}`, price: 10, currency: 'PLN' }).select('id').single();
  if (error) throw new Error(error.message);
  productId = data.id;
});
afterAll(async () => {
  await db.from('payment_transactions').delete().in('id', orders);
  await db.from('products').delete().eq('id', productId);
});
beforeEach(() => { mocks.send.mockReset().mockResolvedValue({ ok: true }); mocks.policy.mockReset().mockResolvedValue(true); });

describe('confirmation of the consent', () => {
  it('is stored in its own column, not in the order metadata', async () => {
    const tx = await order();
    expect(tx.delivery_consent).toEqual(record);
    expect(tx.metadata).toEqual({});
  });

  it('goes once, however often the payment event is repeated, with buyer mails off too', async () => {
    mocks.policy.mockResolvedValue(false);
    const tx = await order();
    await Promise.all([mailDeliveryConsent(db, tx), mailDeliveryConsent(db, tx)]);
    await mailDeliveryConsent(db, tx);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const [mail] = mocks.send.mock.calls[0];
    expect(mail.email).toBe(tx.customer_email);
    expect(mail.transactionalOnly).toBeUndefined();
    expect(mail.data.purchase_product).toBe('TakeOS, Pakiet');
    expect(mail.data.delivery_consent).toMatchObject({ at: expect.stringContaining('2026'), items: [{ text: 'Od razu', products: 'TakeOS, Pakiet' }],
      terms_url: expect.stringContaining('/pl/terms'), privacy_url: expect.stringContaining('/pl/privacy') });
  });

  it('rides in the license mail when buyer mails are on', async () => {
    const purchaseMail = vi.fn(async () => 'sent' as const);
    await mailDeliveryConsent(db, await order(), purchaseMail);
    expect(purchaseMail).toHaveBeenCalledWith({ delivery_consent: expect.objectContaining({ items: expect.any(Array) }) });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('goes on its own when buyer mails are off and the license mail is not sent', async () => {
    mocks.policy.mockResolvedValue(false);
    const purchaseMail = vi.fn(async () => 'skipped' as const);
    await mailDeliveryConsent(db, await order(), purchaseMail);
    expect(purchaseMail).toHaveBeenCalledWith({});
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('tries again after a refusal nothing queued, and not after a queued one', async () => {
    mocks.send.mockResolvedValueOnce({ ok: false, code: 'send_failed' });
    const tx = await order();
    await expect(mailDeliveryConsent(db, tx)).rejects.toThrow();
    await mailDeliveryConsent(db, tx);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    mocks.send.mockResolvedValueOnce({ ok: false, code: 'rate_limited', queued: true });
    const queued = await order();
    await mailDeliveryConsent(db, queued);
    await mailDeliveryConsent(db, queued);
    expect(mocks.send).toHaveBeenCalledTimes(3);
  });

  it('sends nothing for an order that needed no consent', async () => {
    await mailDeliveryConsent(db, await order({ required: false }));
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('keeps its content through the mail preparation', async () => {
    const { error } = await db.rpc('prepare_event_mail', { p_email: `keep-${run}@example.com`, p_data: { locale: 'pl', delivery_consent: { at: 'x', items: [] } } });
    expect(error).toBeNull();
  });
});
