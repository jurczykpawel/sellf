import { z } from 'zod';

export const settingsSchema = z.strictObject({
  foreign_sales_mode: z.enum(['off', 'convert']),
  fx_margin_bps: z.number().int().min(0).max(1000),
  fx_rounding_enabled: z.boolean(),
  currencies: z.array(z.strictObject({ currency: z.string().regex(/^[A-Z]{3}$/), enabled: z.boolean() })).max(40),
});
