import { describe, expect, it } from 'vitest';
import { otherActiveLicensesOfOrder } from '@/lib/license-keys/order-siblings';

describe('otherActiveLicensesOfOrder', () => {
  const active = [{ order_id: 'o1' }, { order_id: 'o1' }, { order_id: 'o1' }, { order_id: 'o2' }];
  it('counts the other active licenses of the same order', () => {
    expect(otherActiveLicensesOfOrder({ order_id: 'o1', revoked_at: null }, active)).toBe(2);
  });
  it('is 0 for a single license order', () => {
    expect(otherActiveLicensesOfOrder({ order_id: 'o2', revoked_at: null }, active)).toBe(0);
  });
  it('does not subtract itself when it is already revoked', () => {
    expect(otherActiveLicensesOfOrder({ order_id: 'o2', revoked_at: '2026-01-01' }, active)).toBe(1);
  });
});

describe('activeProductNamesOfOrder', () => {
  it('lists each product once', async () => {
    const { activeProductNamesOfOrder } = await import('@/lib/license-keys/order-siblings');
    const rows = [{ order_id: 'o1', products: { name: 'A' } }, { order_id: 'o1', products: { name: 'A' } }, { order_id: 'o1', product_name: 'B' }, { order_id: 'o2', product_name: 'C' }];
    expect(activeProductNamesOfOrder('o1', rows)).toEqual(['A', 'B']);
  });
});
