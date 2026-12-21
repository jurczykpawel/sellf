/** Server-side checkout eligibility, before pricing, coupon reservation or a Stripe call.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import { storedCheckoutProfileSchema } from '@/lib/checkout-modules/profile';
import { MANAGED_TAX_CODES } from '@/lib/stripe/managed-tax-codes';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

export interface PaymentModeProduct {
  sales_mode?: string | null;
  stripe_tax_code?: string | null;
  product_type?: string | null;
  checkout_profile?: unknown;
  allow_custom_price?: boolean | null;
  event_mode?: boolean | null;
  is_bundle?: boolean | null;
  price_includes_vat?: boolean | null;
  vat_rate?: number | null;
}

type Locale = 'en' | 'pl' | 'auto';
type Code = keyof typeof en.managedCheckout;
interface Problem { code: Code; error: string; status: number }

export function paymentModeError(code: Code, locale: Locale): Problem {
  return { code, error: (locale === 'pl' ? pl : en).managedCheckout[code],
    status: code === 'MANAGED_SESSION_FAILED' ? 503 : 422 };
}

export function salesMode(product: PaymentModeProduct): string {
  return product.sales_mode ?? 'direct';
}

interface CheckoutContext {
  entry: 'page' | 'embed' | 'bank_transfer' | 'quick_pay';
  locale: Locale;
  bumps?: { product: PaymentModeProduct & { id: string } }[];
  customAmount?: unknown;
  collectTerms?: boolean;
  orderMode?: string | null;
}

export async function paymentModeProblem(
  db: SupabaseClient<Database>, product: PaymentModeProduct & { id?: string }, ctx: CheckoutContext,
): Promise<Problem | null> {
  const fail = (code: Code) => paymentModeError(code, ctx.locale);
  const mode = salesMode(product);
  if (ctx.entry === 'quick_pay' && (ctx.orderMode === 'managed' || mode === 'managed')) return fail('MANAGED_QUICK_PAY_UNAVAILABLE');
  if (ctx.bumps?.some(b => salesMode(b.product) !== mode)) return fail('BUMP_SALES_MODE_MISMATCH');
  if (mode === 'direct') return null;
  if (mode !== 'managed') return fail('MANAGED_SESSION_FAILED');
  if (ctx.entry === 'bank_transfer') return fail('MANAGED_BANK_TRANSFER_UNAVAILABLE');

  const { data: shop, error } = await db.from('shop_config').select('managed_payments_enabled, checkout_collect_terms').single();
  if (error || !shop) return fail('MANAGED_SESSION_FAILED');
  if (!shop.managed_payments_enabled) return fail('MANAGED_PAYMENTS_DISABLED');
  const products = [product, ...(ctx.bumps ?? []).map(b => b.product)];
  for (const p of products) {
    if (!p.stripe_tax_code || !MANAGED_TAX_CODES.has(p.stripe_tax_code)) return fail('MANAGED_TAX_CODE_INVALID');
    if (p.product_type === 'subscription') return fail('MANAGED_SUBSCRIPTION_UNAVAILABLE');
    if (p.allow_custom_price || ctx.customAmount !== undefined) return fail('MANAGED_CUSTOM_PRICE_UNAVAILABLE');
    if (p.event_mode) return fail('MANAGED_EVENT_UNAVAILABLE');
    if (p.price_includes_vat === false && p.vat_rate) return fail('MANAGED_NET_PRICE_UNAVAILABLE');
    if (p.checkout_profile != null) {
      const profile = storedCheckoutProfileSchema.safeParse(p.checkout_profile);
      if (!profile.success) return fail('MANAGED_SESSION_FAILED');
      if (profile.data.modules.some(m => m.id === 'buyer' && m.bank_transfer_for?.length)) return fail('MANAGED_BANK_TRANSFER_UNAVAILABLE');
    }
  }
  const bundles = products.flatMap(p => p.is_bundle && p.id ? [p.id] : []);
  if (bundles.length) {
    const { data, error } = await db.from('bundle_items')
      .select('component:products!bundle_items_component_product_id_fkey!inner(event_mode)')
      .in('bundle_product_id', bundles).eq('component.event_mode', true).limit(1);
    if (error || !data) return fail('MANAGED_SESSION_FAILED');
    if (data.length) return fail('MANAGED_EVENT_UNAVAILABLE');
  }
  if (ctx.entry === 'embed' && (shop.checkout_collect_terms ?? ctx.collectTerms)) return fail('STANDARD_CHECKOUT_REQUIRED');
  return null;
}
