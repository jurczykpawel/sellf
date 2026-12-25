/** Server-side checkout eligibility, before pricing, coupon reservation or a Stripe call.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import { storedCheckoutProfileSchema } from '@/lib/checkout-modules/profile';
import { MANAGED_TAX_CODES } from '@/lib/stripe/managed-tax-codes';
import { shouldShowTosCheckbox } from '@/lib/checkout/tos-display';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

/** The panel offers the payment mode. A shop still sells the regular way until its owner switches the mode on. */
export const MANAGED_PAYMENTS_UI_ENABLED = true;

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
export type ManagedProblemCode = keyof typeof en.managedCheckout;
type Code = ManagedProblemCode;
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
  /** Shop tax mode; with Stripe Tax only an explicit 0 % makes a net price equal to the gross one. */
  taxMode?: string | null;
  termsAccepted?: unknown;
  signedIn?: boolean;
}

/** PURE: what in the product itself rules Managed Payments out. The panel and the server refuse alike. */
export function managedProductProblem(p: PaymentModeProduct, taxMode?: string | null): Code | null {
  if (p.product_type === 'subscription') return 'MANAGED_SUBSCRIPTION_UNAVAILABLE';
  if (p.allow_custom_price) return 'MANAGED_CUSTOM_PRICE_UNAVAILABLE';
  if (p.event_mode) return 'MANAGED_EVENT_UNAVAILABLE';
  if (p.price_includes_vat === false && (taxMode === 'stripe_tax' ? p.vat_rate !== 0 : !!p.vat_rate)) return 'MANAGED_NET_PRICE_UNAVAILABLE';
  if (p.checkout_profile != null) {
    const profile = storedCheckoutProfileSchema.safeParse(p.checkout_profile);
    if (!profile.success) return 'MANAGED_SESSION_FAILED';
    if (profile.data.modules.some(m => m.id === 'buyer' && m.bank_transfer_for?.length)) return 'MANAGED_BANK_TRANSFER_UNAVAILABLE';
  }
  return null;
}

/** PURE: the embed collects no fields, so a managed product with a required one is bought on its product page. */
export function managedNeedsProductPage(p: PaymentModeProduct & { custom_checkout_fields?: unknown }): boolean {
  if (salesMode(p) !== 'managed') return false;
  if (Array.isArray(p.custom_checkout_fields) && p.custom_checkout_fields.some(field => field?.required)) return true;
  const profile = storedCheckoutProfileSchema.safeParse(p.checkout_profile);
  return !!profile.success && profile.data.modules.some(m => m.id === 'phone' && m.required);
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
    const blocker = managedProductProblem(p, ctx.taxMode);
    if (blocker) return fail(blocker);
    if (ctx.customAmount !== undefined) return fail('MANAGED_CUSTOM_PRICE_UNAVAILABLE');
  }
  const bundles = products.flatMap(p => p.is_bundle && p.id ? [p.id] : []);
  if (bundles.length) {
    const { data, error } = await db.from('bundle_items')
      .select('component:products!bundle_items_component_product_id_fkey!inner(event_mode)')
      .in('bundle_product_id', bundles).eq('component.event_mode', true).limit(1);
    if (error || !data) return fail('MANAGED_SESSION_FAILED');
    if (data.length) return fail('MANAGED_EVENT_UNAVAILABLE');
  }
  const collectTerms = shop.checkout_collect_terms ?? ctx.collectTerms ?? false;
  if (ctx.entry === 'embed' && collectTerms) return fail('STANDARD_CHECKOUT_REQUIRED');
  if (ctx.entry === 'page' && shouldShowTosCheckbox(collectTerms, !ctx.signedIn) && ctx.termsAccepted !== true) return fail('MANAGED_TERMS_REQUIRED');
  return null;
}
