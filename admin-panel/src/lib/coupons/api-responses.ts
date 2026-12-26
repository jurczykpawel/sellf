import { z } from 'zod';

const limits = { usage_limit_global: z.number().nullable(), usage_limit_per_user: z.number().nullable() };

export const couponResponse = z.looseObject({
  id: z.string(), code: z.string(), name: z.string().nullable(),
  discount_type: z.enum(['percentage', 'fixed', 'set_price']),
  discount_value: z.number().describe('Percent for percentage. In major currency units, fixed is the discount and set_price is the final unit price of the main product.'),
  currency: z.string().nullable(), is_active: z.boolean(), is_public: z.boolean(),
  starts_at: z.string(), expires_at: z.string().nullable(), ...limits, current_usage_count: z.number(),
  allowed_emails: z.array(z.string()).nullable(), allowed_product_ids: z.array(z.string()).nullable(),
  exclude_order_bumps: z.boolean(), is_oto_coupon: z.boolean(), oto_offer_id: z.string().nullable(),
  source_transaction_id: z.string().nullable(), created_at: z.string(), updated_at: z.string(),
});

const amount = z.number().describe('Discount in major currency units.');
const total = amount.nullable().describe('Discount in major currency units, null for multiple currencies.');
const breakdown = z.array(z.looseObject({ currency: z.string().nullable(), amount }));
const usage = z.looseObject({ count: z.number(), amount: total, amount_by_currency: breakdown });

export const couponStatsResponse = z.looseObject({
  coupon_id: z.string(), coupon_code: z.string(), currency: z.string().nullable(),
  summary: z.looseObject({
    total_redemptions: z.number(), total_discount_amount: total, total_discount_by_currency: breakdown,
    unique_users: z.number(), ...limits, remaining_global_uses: z.number().nullable(),
  }),
  recent_redemptions: z.array(z.looseObject({
    id: z.string(), customer_email: z.string().nullable(), discount_amount: amount,
    currency: z.string().nullable(), redeemed_at: z.string(), transaction_id: z.string().nullable(),
  })),
  daily_usage: z.array(usage.extend({ date: z.string() })),
  usage_by_product: z.array(usage.extend({ product_id: z.string(), product_name: z.string() })),
});
