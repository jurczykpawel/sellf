'use server';

/** Shop switch for Managed Payments and the mode suggested for new products. @see components/settings/ManagedPaymentsSettings.tsx */
import { z } from 'zod';
import { withAdminAuth } from '@/lib/actions/admin-auth';
import { MANAGED_PAYMENTS_UI_ENABLED } from '@/lib/orders/payment-mode';

export interface SalesModeSettings { default_sales_mode: 'direct' | 'managed'; managed_payments_enabled: boolean }

const schema = z.object({ default_sales_mode: z.enum(['direct', 'managed']), managed_payments_enabled: z.boolean() }).strict();

export async function getSalesModeSettings() {
  return withAdminAuth<SalesModeSettings>(async ({ supabase }) => {
    const { data } = await supabase.from('shop_config').select('default_sales_mode,managed_payments_enabled').single();
    return data ? { success: true, data: data as SalesModeSettings } : { success: false };
  });
}

export async function saveSalesModeSettings(input: unknown) {
  return withAdminAuth(async ({ supabase }) => {
    const parsed = schema.safeParse(input);
    if (!MANAGED_PAYMENTS_UI_ENABLED || !parsed.success) return { success: false };
    const { error } = await supabase.rpc('admin_update_sales_mode_settings', {
      p_default_sales_mode: parsed.data.default_sales_mode, p_managed_payments_enabled: parsed.data.managed_payments_enabled,
    });
    return { success: !error };
  }, { mutating: true });
}
