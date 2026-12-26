import { z } from 'zod';

const minor = z.number().describe('Minor currency units (e.g. grosze for PLN)');
const amounts = z.record(z.string(), minor);
const windows = { today: minor, this_week: minor, this_month: minor, total: minor };
const activity = { date: z.string(), transactions: z.number(), revenue: minor };
const productFilter = { product_id: z.string().nullable() };

export const dashboardResponse = z.looseObject({
  revenue: z.looseObject({ ...windows, total_refunded: minor, net_revenue: minor, by_currency: amounts }),
  transactions: z.looseObject({ today: z.number(), this_week: z.number(), this_month: z.number(), total: z.number() }),
  products: z.looseObject({ active: z.number(), total: z.number() }),
  users: z.looseObject({ total: z.number(), with_access: z.number() }),
  refunds: z.looseObject({ pending_count: z.number(), total_refunded: minor }),
  recent_activity: z.array(z.looseObject(activity)),
  generated_at: z.string(),
  filters: z.looseObject(productFilter),
});

export const revenueResponse = z.looseObject({
  summary: z.looseObject({
    total_revenue: minor, total_refunded: minor, net_revenue: minor,
    total_transactions: z.number(), average_order_value: minor,
    by_currency: z.record(z.string(), z.looseObject({ revenue: minor, transactions: z.number(), refunded: minor })),
  }),
  breakdown: z.array(z.looseObject({ ...activity, by_currency: amounts })),
  comparison: z.looseObject({
    previous_period: z.looseObject({ start: z.string(), end: z.string(), revenue: minor, transactions: z.number() }),
    revenue_change_percent: z.number(), transaction_change_percent: z.number(),
  }),
  filters: z.looseObject({
    ...productFilter, period: z.string(), start_date: z.string(), end_date: z.string(), group_by: z.string(),
  }),
  generated_at: z.string(),
});

export const topProductsResponse = z.looseObject({
  products: z.array(z.looseObject({
    product_id: z.string(), name: z.string(), slug: z.string(), is_active: z.boolean(),
    current_price: z.number().describe('Major currency units (e.g. PLN)'), current_currency: z.string(),
    revenue: minor, sales_count: z.number(), average_price: minor,
    by_currency: z.record(z.string(), z.looseObject({ revenue: minor, count: z.number() })),
    rank: z.number(), revenue_share: z.number(), sales_share: z.number(),
  })),
  // The empty ranking omits both summary and filters.start_date.
  summary: z.looseObject({ total_products: z.number(), total_revenue: minor, total_sales: z.number() }).optional(),
  filters: z.looseObject({ period: z.string(), start_date: z.string().optional(), limit: z.number(), sort_by: z.string() }),
  generated_at: z.string(),
});
