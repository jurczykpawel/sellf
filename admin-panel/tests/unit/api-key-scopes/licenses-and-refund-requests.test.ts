/** Licenses and refund requests name the buyer only for a key with a buyer-data scope. @see src/lib/api/api-keys.ts */
import { call, cleanup, db, makeAdmin, makeKey, makeOrder, makeProduct, session, tag } from './shop';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GET as getLicense } from '@/app/api/v1/licenses/[id]/route';
import { GET as listLicenses } from '@/app/api/v1/licenses/route';
import { GET as getRefundRequest } from '@/app/api/v1/refund-requests/[id]/route';
import { GET as listRefundRequests } from '@/app/api/v1/refund-requests/route';

vi.mock('@/lib/license/resolve', async original => ({ ...await original<typeof import('@/lib/license/resolve')>(), checkFeature: async () => true }));

const NARROW = ['licenses:read', 'refund-requests:read'];
const buyer = `anna-${tag()}@example.com`;
const orderId = `pi_${tag()}`;
const token = `signed-${tag()}`;
const license = randomUUID();
let admin: Awaited<ReturnType<typeof makeAdmin>>;
let product: string, order: string, refund: string;
const keys: Record<string, string | null> = { 'administrator session': null };

beforeAll(async () => {
  admin = await makeAdmin();
  keys.narrow = (await makeKey(admin.adminId, NARROW)).key;
  keys['key with users:read'] = (await makeKey(admin.adminId, [...NARROW, 'users:read'])).key;
  keys['key with payments:read'] = (await makeKey(admin.adminId, [...NARROW, 'payments:read'])).key;
  const client = await db();
  product = (await makeProduct()).id;
  order = (await makeOrder(product, { customer_email: buyer, stripe_payment_intent_id: orderId })).id;
  const issued = await client.from('issued_licenses').insert({ id: license, order_id: orderId, product_id: product, email: buyer, kid: 'kid', license_key: token, original_seller_id: admin.userId });
  if (issued.error) throw issued.error;
  cleanup(async () => { await client.from('issued_licenses').delete().eq('id', license); });
  const asked = await client.from('refund_requests').insert({ transaction_id: order, customer_email: buyer, requested_amount: 20, currency: 'USD', product_id: product }).select('id').single();
  if (asked.error) throw asked.error;
  refund = asked.data.id;
  cleanup(async () => { await client.from('refund_requests').delete().eq('id', refund); });
}, 60_000);

/** The four answers about one buyer, as the given key reads them. */
async function read(reader: string) {
  const key = keys[reader];
  session.sessionUser = key === null ? { id: admin.userId, email: admin.email } : null;
  try {
    const data = async (handler: unknown, options: Parameters<typeof call>[2]) => (await call(handler, key, options)).body.data;
    return {
      licenses: await data(listLicenses, { path: `licenses?product_id=${product}` }),
      license: await data(getLicense, { id: license }),
      refunds: await data(listRefundRequests, { path: `refund-requests?product_id=${product}` }),
      refund: await data(getRefundRequest, { id: refund }),
    };
  } finally { session.sessionUser = null; }
}

it('a key without a buyer-data scope gets the licenses and requests without the buyer', async () => {
  const answers = await read('narrow');
  expect(answers.licenses).toEqual([expect.objectContaining({ id: license, productId: product, status: 'active', email: null, order: null })]);
  expect(answers.licenses[0]).not.toHaveProperty('token');
  expect(answers.license).toMatchObject({ id: license, status: 'active', email: null, order: null, token: null });
  const hidden = { id: refund, status: 'pending', requested_amount: 20, customer_email: null, transaction_id: null };
  expect(answers.refunds).toEqual([expect.objectContaining({ ...hidden, transaction: expect.objectContaining({ id: null, customer_email: null, amount: 20 }) })]);
  expect(answers.refund).toMatchObject({ ...hidden, transaction: { id: null, customer_email: null, stripe_payment_intent_id: null, amount: 20 } });
  for (const value of [buyer, orderId, order, token]) expect(JSON.stringify(answers)).not.toContain(value);
});

describe.each(['key with users:read', 'key with payments:read', 'administrator session'])('%s', reader => {
  it('reads the buyer as before', async () => {
    const answers = await read(reader);
    expect(answers.licenses[0]).toMatchObject({ email: buyer, order: orderId });
    expect(answers.license).toMatchObject({ email: buyer, order: orderId, token });
    expect(answers.refunds[0]).toMatchObject({ customer_email: buyer, transaction_id: order, transaction: { id: order, customer_email: buyer } });
    expect(answers.refund).toMatchObject({ customer_email: buyer, transaction_id: order, transaction: { id: order, customer_email: buyer, stripe_payment_intent_id: orderId } });
  });
});
