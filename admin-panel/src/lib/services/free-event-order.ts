/**
 * Registration for an event date whose order total is zero (a 0 price tier or a full-discount code).
 * The request is saved as a free-grant request and claimed once the buyer's address is confirmed; only then
 * is a seat taken, so nobody can fill a date with other people's addresses.
 * @see supabase/migrations/20261225090000_release_2026_12_7.sql (place_free_event_order)
 */
import 'server-only';
import { z } from 'zod';
import { validateCheckoutModules } from '@/lib/checkout-modules/validate';
import { resolveEventCheckout } from '@/lib/events/checkout';
import { purchaseEventMail } from '@/lib/events/mail';
import { sendTrustedMagicLink } from '@/lib/auth/magic-link/request';
import { postCheckoutRedirect } from '@/lib/auth/magic-link/retry';
import { validateFreeGrantFields } from '@/lib/services/free-grant-context';
import { buildCheckoutLineSpecs, buildOrderSnapshotLines } from '@/lib/services/checkout-line-items';
import { fulfillPaidOrder } from '@/lib/services/fulfill-paid-order';
import { loadCheckoutBumps, verifyCheckoutCoupon } from '@/lib/orders/checkout-order';
import { isMaintenanceActive } from '@/lib/maintenance/guard';
import { ProductValidationService } from '@/lib/services/product-validation';
import type { ValidatedProduct } from '@/lib/services/product-validation';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/types/database';

export const eventRegistrationSchema = z.object({
  sessionId: z.uuid(), quantity: z.number().int().min(1).max(100), bumpProductIds: z.array(z.uuid()).max(20),
  moduleValues: z.record(z.string(), z.unknown()), termsAccepted: z.boolean().optional(), locale: z.enum(['pl', 'en']),
});
export type EventRegistration = z.infer<typeof eventRegistrationSchema>;
/** The stored form: the request plus what only the server knows. */
type SavedRegistration = EventRegistration & { couponCode?: string; ip: string; transaction_id?: string };
type Db = SupabaseClient<Database>;
type Refusal = { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };
const refuse = (error: string, status = 400): Refusal => ({ ok: false, status, error });
const unavailable = refuse('request_unavailable', 404);

/** Price and lines of the registration as of now; refused when it is no longer free or no longer possible. */
async function priceRegistration(db: Db, productId: string, saved: SavedRegistration, email: string, customFields: Record<string, string>) {
  const { data: product, error } = await db.from('products').select('*').eq('id', productId).eq('is_active', true).maybeSingle();
  if (error || !product?.event_mode) return refuse('Product not available for purchase', 404);
  try { ProductValidationService.validateTemporalAvailability(product as unknown as ValidatedProduct); }
  catch { return refuse('Product not available for purchase', 404); }

  let details: Record<string, unknown> = {};
  let quantity = 1;
  if (product.checkout_profile != null) {
    const result = validateCheckoutModules(product.checkout_profile, saved.moduleValues,
      { locale: saved.locale, currency: product.currency, termsAccepted: saved.termsAccepted });
    if (!result.success) return { ...refuse('Invalid order details', result.status), errors: result.errors };
    details = result.details;
    quantity = result.quantity;
  }
  if (saved.quantity !== quantity) return refuse('Invalid order quantity');

  const event = await resolveEventCheckout(db, { productId, sessionId: saved.sessionId, email, ip: saved.ip, quantity, replacing: null });
  if (!event.success) return refuse(event.error, event.status);
  let coupon = null;
  if (saved.couponCode) {
    const verified = await verifyCheckoutCoupon(db, { code: saved.couponCode, productId, email, currency: product.currency });
    if (!verified.ok) return refuse(verified.error, verified.status);
    coupon = verified.coupon;
  }
  const bumps = await loadCheckoutBumps(db, product, saved.bumpProductIds);
  const toProduct = (p: typeof product) => ({ id: p.id, name: p.name, currency: p.currency,
    vatRate: p.vat_rate, priceIncludesVat: p.price_includes_vat ?? undefined, vatExempt: p.vat_exempt ?? undefined });
  const { specs, totalMinor } = buildCheckoutLineSpecs({ main: toProduct(product), mainPrice: event.price, quantity,
    bumps: bumps.map(bump => ({ product: toProduct(bump.product as typeof product), price: bump.price })), coupon, taxMode: 'local' });
  if (totalMinor !== 0) return refuse('event_price_changed', 409);
  const lines = buildOrderSnapshotLines(specs, {
    orderBumpIds: Object.fromEntries(bumps.map(bump => [bump.product.id, bump.orderBumpId])),
    accessOverrides: Object.fromEntries(bumps.map(bump => [bump.product.id, bump.accessDuration])),
  });
  lines[0].session_id = saved.sessionId;
  const order = {
    product_id: productId, currency: product.currency.toUpperCase(), coupon_id: coupon?.id ?? null,
    order_details: { v: 1, ...details }, custom_field_values: customFields,
    metadata: { event_ip: saved.ip, locale: saved.locale, terms_accepted: saved.termsAccepted ? 'true' : '', form_confirmed: true },
  };
  return { ok: true as const, product, order, lines };
}

/** Checks the registration and stores it; no seat is taken here. */
export async function saveEventRegistration(db: Db, input: {
  email: string; slug: string; registration: EventRegistration; couponCode?: string; ip: string; customFieldValues?: unknown;
}): Promise<{ ok: true; requestId: string; productId: string; productName: string } | Refusal | { ok: false; status: number; error: 'maintenance' | 'send_failed'; fieldErrors?: undefined }> {
  if (await isMaintenanceActive()) return { ok: false, status: 503, error: 'maintenance' };
  const fields = await validateFreeGrantFields(db, input.slug, input.customFieldValues);
  if (!fields.ok) return { ...refuse('Invalid custom field values'), fieldErrors: fields.fieldErrors };
  const email = input.email.trim().toLowerCase();
  const saved: SavedRegistration = { ...input.registration, ip: input.ip, ...(input.couponCode ? { couponCode: input.couponCode } : {}) };
  const priced = await priceRegistration(db, fields.productId, saved, email, fields.values);
  if (!priced.ok) return priced;
  const { data, error } = await db.rpc('prepare_free_grant', { p_email: email, p_product_id: fields.productId,
    p_values: fields.values, p_event_order: saved as unknown as Json });
  if (error || !data) return { ok: false, status: 500, error: 'send_failed' };
  return { ok: true, requestId: data, productId: fields.productId, productName: fields.productName };
}

/**
 * Places the saved registration for its confirmed owner: order, seat and access in one transaction, then the
 * purchase effects and the confirmation mail. A second claim of the same request answers with the same order.
 */
export async function claimEventRegistration(db: Db, input: { userId: string; email: string; productId: string; requestId?: string }):
  Promise<{ ok: true; transactionId: string; already: boolean } | Refusal> {
  const email = input.email.trim().toLowerCase();
  let query = db.from('free_grant_contexts').select('id,custom_field_values,event_order,claimed_at')
    .eq('email', email).eq('product_id', input.productId).not('event_order', 'is', null);
  query = input.requestId ? query.eq('id', input.requestId) : query.is('claimed_at', null).order('created_at', { ascending: false }).limit(1);
  const { data: context, error } = await query.maybeSingle();
  if (error || !context) return unavailable;
  const saved = context.event_order as unknown as SavedRegistration;
  if (context.claimed_at) return saved.transaction_id ? { ok: true, transactionId: saved.transaction_id, already: true } : unavailable;

  const priced = await priceRegistration(db, input.productId, saved, email, (context.custom_field_values ?? {}) as Record<string, string>);
  if (!priced.ok) return priced;
  if (!priced.product.allow_repeat_purchase) {
    const { data: held } = await db.from('user_product_access').select('access_expires_at')
      .eq('user_id', input.userId).eq('product_id', input.productId).maybeSingle();
    if (held && (!held.access_expires_at || new Date(held.access_expires_at) > new Date())) return refuse('You already have access to this product');
  }
  const placed = await db.rpc('place_free_event_order', { p_context_id: context.id, p_user_id: input.userId,
    p_order: priced.order as unknown as Json, p_lines: priced.lines as unknown as Json });
  if (placed.error) {
    const known = ['sold_out', 'event_price_changed', 'event_hold_limit'].find(code => placed.error.message === code);
    if (!known) console.error('[free-event-order] Placement failed:', placed.error.code, placed.error.message);
    return known ? refuse(known, known === 'event_hold_limit' ? 429 : 409) : refuse('Order placement failed', 500);
  }
  const result = placed.data as { transaction_id: string; already: boolean };
  if (!result.already) await deliver(db, { transactionId: result.transaction_id, productId: input.productId,
    slug: priced.product.slug, email, currency: priced.order.currency, locale: saved.locale });
  return { ok: true, transactionId: result.transaction_id, already: result.already };
}

/** The order stands whatever happens here; a failure is logged and leaves fulfillment pending. */
async function deliver(db: Db, order: { transactionId: string; productId: string; slug: string; email: string; currency: string; locale: 'pl' | 'en' }) {
  try {
    await fulfillPaidOrder({ supabase: db, transactionId: order.transactionId, provider: { kind: 'free' },
      productId: order.productId, customerEmail: order.email, amount: 0, currency: order.currency });
    const data = await purchaseEventMail(order.email, order.productId, undefined, undefined, order.locale, { transactionId: order.transactionId });
    // A license order was already confirmed by its license mail.
    if (data.license_key) return;
    await sendTrustedMagicLink({ email: order.email, redirectTo: postCheckoutRedirect(order.slug, order.locale),
      data: { ...data, locale: order.locale }, retry: 'post_checkout', transactionalOnly: true });
  } catch (error) {
    console.error('[free-event-order] Delivery incomplete:', order.transactionId, error instanceof Error ? error.message : 'Unknown error');
  }
}
