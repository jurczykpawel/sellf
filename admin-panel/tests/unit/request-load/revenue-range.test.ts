/** The revenue report has at most 3660 buckets. @see src/app/api/v1/analytics/revenue/route.ts */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const groups = vi.hoisted(() => vi.fn(async () => []));
vi.mock('@/lib/payments/statistics', () => ({ getRevenueGroups: groups, countRevenueOrders: () => 0 }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ supabase: {} }) }));
import { GET } from '@/app/api/v1/analytics/revenue/route';

const get = async (query: string) => {
  const res = await GET(new NextRequest(`http://shop.example/api/v1/analytics/revenue?${query}`));
  return { status: res.status, body: await res.json() };
};
beforeEach(() => groups.mockClear());

describe('revenue report size', () => {
  it('serves 10 years by day and period=all by month', async () => {
    const tenYears = await get('start_date=2016-01-01&end_date=2025-12-31&group_by=day');
    expect(tenYears.status).toBe(200);
    expect(tenYears.body.data.breakdown).toHaveLength(3653);
    expect((await get('period=all')).status).toBe(200);
  });

  it.each(['day', 'week', 'month'])('refuses years 0001 to 9999 by %s before reading the database', async group => {
    const res = await get(`start_date=0001-01-01&end_date=9999-12-31&group_by=${group}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INPUT');
    expect(groups).not.toHaveBeenCalled();
  });

  it('refuses 11 years by day with a hint, and serves them by week', async () => {
    const res = await get('start_date=2015-01-01&end_date=2025-12-31&group_by=day');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('group_by=week|month');
    expect((await get('start_date=2015-01-01&end_date=2025-12-31')).status).toBe(400);
    expect((await get('start_date=2015-01-01&end_date=2025-12-31&group_by=week')).status).toBe(200);
  });
});
