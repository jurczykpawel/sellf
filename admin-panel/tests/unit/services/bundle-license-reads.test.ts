import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { issueLicensesForOrder } from '@/lib/services/bundle-order';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
vi.mock('@/lib/utils/canonical-url', () => ({ getCanonicalOriginOrNull: () => null }));

function bundle() {
  const size = 2;
  const productIds = Array.from({ length: size }, () => randomUUID());
  const orderId = randomUUID();
  const keys = new Map<string, string>();
  const from = (table: string) => {
    const filters = new Map<string, string>();
    const query = {
      select: () => query,
      eq(column: string, value: string) {
        filters.set(column, value);
        return query;
      },
      in: () => query,
      not: async () => ({ data: [], error: null }),
      async maybeSingle() {
        if (table === 'products') return { data: { issue_license_on_purchase: false } };
        const token = keys.get(filters.get('order_id') + '/' + filters.get('product_id'));
        return { data: token ? { id: randomUUID(), license_key: token, kid: randomUUID(), seller_id: randomUUID() } : null };
      },
    };
    return query;
  };
  const claims = { [productIds[1]]: { orderId: randomUUID() } };
  const args = { productIds, orderId, claims, userId: randomUUID(), email: `${randomUUID()}@example.test` };
  return { args, keys, issue: () => issueLicensesForOrder({ from } as never, args) };
}

it('keeps an existing component key in the order after issuance is disabled', async () => {
  const { args, keys, issue } = bundle();
  const productId = args.productIds[1];
  const token = randomUUID();
  keys.set(`${args.claims[productId].orderId}/${productId}`, token);
  expect(await issue()).toEqual([expect.objectContaining({ productId, token })]);
});
