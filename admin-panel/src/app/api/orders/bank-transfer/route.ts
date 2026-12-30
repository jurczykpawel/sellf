/** Public transfer placement. @see lib/orders/bank-transfer-config.ts */
import { validateOrderFieldValues } from '@/lib/license-keys/order-field-values';
import { belowSellerMinimum } from '@/lib/payment/custom-amount';
import { bumpOfferCookie, chargedBumpPrice } from '@/lib/orders/bump-offer';
import { BUMP_OFFER_ENDED } from '@/lib/checkout/bump-offer-code';
import { after, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { shouldShowTosCheckbox } from '@/lib/checkout/tos-display';
import { checkoutCurrency, productCurrencyRequired } from '@/lib/fx/checkout';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import { normalizeCouponCode } from '@/lib/coupons/normalize-code';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { verifyCaptchaToken } from '@/lib/captcha/verify';
import { validateCheckoutModules } from '@/lib/checkout-modules/validate';
import { ORDER_PAYLOAD_MAX_BYTES, transferOrderPayloadByteLength } from '@/lib/checkout-modules/order-details';
import { annotateViesStatus } from '@/lib/validation/vies';
import { resolveEventCheckout } from '@/lib/events/checkout';
import { bankTransferConfigSchema, canUseBankTransfer } from '@/lib/orders/bank-transfer-config';
import { issueInvoiceForTransaction } from '@/lib/invoicing/service';
import { createTransferTokenSigner } from '@/lib/orders/transfer-token';
import { sendOrderNotice } from '@/lib/orders/transfer-mail';
import { dispatchTransferEvent } from '@/lib/orders/bank-transfer-service';
import { checkRateLimit, getRateLimitIdentifier } from '@/lib/rate-limiting';
import { checkIdentityRateLimit } from '@/lib/security/identity-rate-limit';
import { getClientIp, rateLimitSource } from '@/lib/security/client-ip';
import { holdCheckout, saleUnitsRefusal, SALE_UNITS_CODE } from '@/lib/checkout/holds';
import { couponBudgetSpent, recordRejectedCouponAttempt } from '@/lib/coupons/rejection-limit';
import { ATTRIBUTION_REF_KEY, attributionRequestContext, storeCheckoutAttribution } from '@/lib/attribution/store';
import { buildCheckoutLineSpecs, buildOrderSnapshotLines } from '@/lib/services/checkout-line-items';
import { getEffectiveUnitPrice } from '@/lib/services/omnibus';
import { paymentModeProblem } from '@/lib/orders/payment-mode';
import { signCheckoutBinding } from '@/lib/security/checkout-binding';
import { ownCheckoutSessionId, releaseCheckoutSession } from '@/lib/stripe/checkout-expiration';
import { ProductValidationService } from '@/lib/services/product-validation';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkoutUser } from '@/lib/checkout/checkout-user';
import { createClient } from '@/lib/supabase/server';
import { validateCustomFieldDefinitions } from '@/lib/validations/custom-checkout-fields';
import type { NextRequest } from 'next/server';
import type { ValidatedProduct } from '@/lib/services/product-validation';
import type { Json } from '@/types/database';
import { isJsonContentType } from '@/lib/security/session-write-guard';
import { acceptedConsentSchema, consentGroups, DELIVERY_CONSENT_CODE, hasConsent } from '@/lib/orders/delivery-consent';
import { consentRecord, localizedConsentProducts } from '@/lib/orders/delivery-consent-server';
const inputSchema = z.object({
  currency: checkoutCurrency, productId: z.uuid(), email: z.email().max(254), quantity: z.number().int().min(1).max(100).optional(),
  sessionId: z.uuid().optional(), bumpProductIds: z.array(z.uuid()).max(20).default([]), couponCode: z.string().trim().max(100).optional(),
  moduleValues: z.record(z.string(), z.unknown()), termsAccepted: z.boolean().optional(), locale: z.enum(['pl', 'en']).default('en'),
  captchaToken: z.string().min(1).max(16384), customFieldValues: z.record(z.string(), z.string()).optional(),
  attribution: z.record(z.string(), z.unknown()).optional(), saleSoldOut: z.boolean().optional(),
  /** Add-ons the page showed at their counted special price. */
  shownBumpOffers: z.array(z.uuid()).max(20).optional(),
  shownUnitPrice: z.number().nonnegative().optional(),
  deliveryConsent: acceptedConsentSchema.optional(),
  /** The card session this tab started before the buyer chose a transfer. */
  cardSession: z.object({ clientSecret: z.string().max(2000), bindingToken: z.string().max(500) }).strict().optional(),
}).strict();
/** Orders an hour for one e-mail or NIP (each): per network and across networks. */
const TRANSFER_IDENTITY_LIMITS = { perNetwork: 10, total: 40 };
const TRANSFER_IDENTITY_WINDOW_MINUTES = 60;
const couponSchema = z.object({ valid: z.literal(true), id: z.uuid(), code: z.string(), discount_type: z.enum(['percentage', 'fixed', 'set_price']),
  discount_value: z.number(), exclude_order_bumps: z.boolean(), allowed_product_ids: z.array(z.string()).optional() });
export async function POST(request: NextRequest): Promise<NextResponse> {
  const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
  try {
    if (!isJsonContentType(request)) return fail('JSON required', 415);
    const user = await checkoutUser(await createClient());
    if (user === undefined) return fail('Account unavailable', 503);
    if (!await checkRateLimit('bank_transfer_place', 10, 5)) return fail('Too many orders', 429);
    const parsed = inputSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return fail('Invalid order');
    const body = parsed.data;
    const signToken = createTransferTokenSigner();
    if (!(await verifyCaptchaToken(body.captchaToken)).success) return fail('Captcha required', 403);
    const email = (user?.email ?? body.email).trim().toLowerCase();
    const checkoutConfig = await getCheckoutConfig();
    const termsRequired = shouldShowTosCheckbox(checkoutConfig.collect_terms_of_service, !user);
    if (termsRequired && body.termsAccepted !== true) return fail('Terms acceptance required');
    if (!await ProductValidationService.validateEmail(email)) return fail('Invalid email');
    const db = createAdminClient();
    const { data: product, error } = await db.from('products').select('*').eq('id', body.productId).eq('is_active', true).single();
    if (error || !product) return fail('Product not found', 404);
    if (body.currency && body.currency !== product.currency) return NextResponse.json(productCurrencyRequired, { status: 400 });
    const problem = await paymentModeProblem(db, product, { entry: 'bank_transfer', locale: body.locale });
    if (problem) return NextResponse.json({ error: problem.error, code: problem.code }, { status: problem.status });
    ProductValidationService.validateTemporalAvailability(product as ValidatedProduct);
    const { data: settings } = await db.from('bank_transfer_config').select('*').single();
    const config = bankTransferConfigSchema.safeParse(settings && Object.fromEntries(Object.entries(settings).filter(([k]) => k !== 'id')));
    const party = body.moduleValues.buyer;
    if (!config.success || !canUseBankTransfer(config.data.bank_transfer_enabled, product.checkout_profile, party && typeof party === 'object' && 'type' in party ? party.type : undefined)) return fail('Transfer unavailable');
    const validation = validateCheckoutModules(product.checkout_profile, body.moduleValues, {
      locale: body.locale, currency: product.currency, termsAccepted: body.termsAccepted,
    });
    if (!validation.success) return NextResponse.json({ errors: validation.errors }, { status: validation.status });
    await annotateViesStatus(validation.details);
    const buyer = validation.details.buyer;
    if (!buyer || typeof buyer !== 'object' || Array.isArray(buyer)) return fail('Transfer unavailable');
    buyer.email = email;
    if (body.quantity !== undefined && body.quantity !== validation.quantity) return fail('Quantity mismatch');
    const defs = validateCustomFieldDefinitions(product.custom_checkout_fields ?? []);
    if (!defs.ok) return fail('Invalid checkout configuration', 500);
    const custom = validateOrderFieldValues(defs.value, body.customFieldValues ?? {}, { requireAll: true });
    if (!custom.ok) return NextResponse.json({ error: 'Invalid custom fields', fieldErrors: custom.errors }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    const card = body.cardSession;
    const requestedId = card ? ownCheckoutSessionId(card.clientSecret, card.bindingToken, { userId: user?.id ?? null, productId: product.id }) : null;
    if (card && !requestedId) return NextResponse.json({ error: 'Invalid checkout binding', code: 'CHECKOUT_BINDING' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    const cards = new Map<string, NonNullable<typeof card>>();
    if (card && requestedId) cards.set(requestedId, card);
    if (user) {
      const { data, error, count } = await db.from('payment_transactions').select('session_id', { count: 'exact' })
        .eq('user_id', user.id).eq('product_id', product.id).eq('status', 'pending')
        .like('session_id', 'cs\\_%').is('metadata->sellf_renewal', null)
        .order('created_at', { ascending: false }).order('id', { ascending: false });
      if (error || data.length !== count) return fail('Order unavailable', 503);
      for (const { session_id: id } of data) {
        if (id) cards.set(id, { clientSecret: id,
          bindingToken: signCheckoutBinding({ stripeObjectId: id, userId: user.id, productId: product.id }) });
      }
    }
    // Availability checks can exclude one reservation: the tab's, otherwise the newest on the account.
    const cardSessionId = cards.keys().next().value ?? null;
    let price = getEffectiveUnitPrice(product);
    const ip = rateLimitSource(getClientIp(request));
    if (product.event_mode) {
      const event = await resolveEventCheckout(db, { productId: product.id, sessionId: body.sessionId, email, ip, quantity: validation.quantity, replacing: cardSessionId });
      if (!event.success) return fail(event.error, event.status);
      price = event.price;
    }
    // The buyer accepted the regular price after the sale units ran out; the database counts the units at placement.
    if (body.saleSoldOut && !product.event_mode && product.sale_quantity_limit != null && price === product.sale_price) {
      const units = await holdCheckout(db, { sessionId: cardSessionId, store: false, productId: product.id, couponId: null, quantity: validation.quantity,
        unitPrice: price, currency: product.currency, email, source: null, expiresAt: null });
      if (!units.ok && units.left === 0) price = product.price;
    }
    if (!product.event_mode && body.shownUnitPrice != null && body.shownUnitPrice !== price) {
      return NextResponse.json({ code: 'price_changed', price }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
    }
    const lowPrice = product.event_mode ? null : belowSellerMinimum(price, product);
    if (lowPrice) return fail(lowPrice);
    const { data: offers, error: offerError } = await db.rpc('get_product_order_bumps', { product_id_param: product.id });
    if (offerError) return fail('Order bumps unavailable', 503);
    const requested = [...new Set(body.bumpProductIds)];
    const selected = requested.map(id => offers?.find(b => b.bump_product_id === id && b.bump_currency.toUpperCase() === product.currency.toUpperCase()));
    if (selected.some(b => !b)) return fail('Invalid order bump');
    const { data: bumpRows, error: bumpError } = requested.length
      ? await db.from('products').select('*').in('id', requested).eq('is_active', true) : { data: [], error: null };
    if (bumpError || bumpRows?.length !== requested.length) return fail('Invalid order bump');
    const charged = new Map(selected.map(b => [b!.bump_product_id,
      chargedBumpPrice(b!, request.cookies.get(bumpOfferCookie(b!.bump_id))?.value, b!.bump_id)]));
    // The buyer saw a price that has ended meanwhile: no order yet, the page shows the new one first.
    const ended = (body.shownBumpOffers ?? []).filter(id => charged.get(id)?.offerEnded);
    if (ended.length) {
      return NextResponse.json({ error: 'Special offer ended', code: BUMP_OFFER_ENDED, endedBumpOffers: ended }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
    }
    const consentNeeded = consentGroups(localizedConsentProducts([product, ...(bumpRows ?? [])], body.locale), body.locale);
    if (!hasConsent(consentNeeded, body.deliveryConsent)) {
      return NextResponse.json({ error: 'Consent required', code: DELIVERY_CONSENT_CODE, deliveryConsent: consentNeeded }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    const orderBumpIds: Record<string, string> = {}; const accessOverrides: Record<string, number | null> = {};
    const toProduct = (p: typeof product) => ({ id: p.id, name: p.name, currency: p.currency,
      vatRate: p.vat_rate, priceIncludesVat: p.price_includes_vat, vatExempt: p.vat_exempt });
    const bumps = (bumpRows ?? []).map(p => {
      const offer = selected.find(b => b?.bump_product_id === p.id)!;
      orderBumpIds[p.id] = offer.bump_id; accessOverrides[p.id] = offer.bump_access_duration;
      return { product: toProduct(p), price: charged.get(p.id)!.price };
    });
    let coupon = null;
    if (body.couponCode) {
      if (await couponBudgetSpent(body.couponCode)) return fail('Too many attempts', 429);
      const verified = await db.rpc('verify_coupon', { code_param: normalizeCouponCode(body.couponCode), product_id_param: product.id,
        customer_email_param: email, currency_param: product.currency, reserve_param: false,
        p_session_id: cardSessionId ?? undefined });
      const value = couponSchema.safeParse(verified.data);
      if (verified.error || !value.success) {
        if (!verified.error && !await recordRejectedCouponAttempt(body.couponCode)) return fail('Too many attempts', 429);
        return fail('Invalid coupon');
      }
      coupon = value.data;
    }
    const { specs, isFree } = buildCheckoutLineSpecs({ main: toProduct(product), mainPrice: price,
      quantity: validation.quantity, bumps, coupon, taxMode: 'local' });
    if (isFree) return fail('Transfer requires a positive amount');
    const lines = buildOrderSnapshotLines(specs, { orderBumpIds, accessOverrides });
    if (product.event_mode) lines[0].session_id = body.sessionId;
    // The order row is inserted inside the RPC; its snapshot trigger reads this reference.
    const attributionRef = crypto.randomUUID();
    const order = {
      product_id: product.id, currency: product.currency.toUpperCase(), customer_email: email, user_id: user?.id ?? null, terms_required: termsRequired,
      order_details: { v: 1, ...validation.details }, custom_field_values: custom.values, coupon_id: coupon?.id ?? null,
      metadata: { event_ip: ip, locale: body.locale, [ATTRIBUTION_REF_KEY]: attributionRef,
        delivery_consent: consentRecord(consentNeeded, body.locale) },
    };
    // Measured as place_order will see it, before any write (attribution included).
    if (transferOrderPayloadByteLength(order, {
      grantAccessOnPlacement: config.data.bank_transfer_grant_access_on_placement, eventMode: Boolean(product.event_mode),
    }) > ORDER_PAYLOAD_MAX_BYTES) {
      return NextResponse.json({ errors: [{ field: 'moduleValues', code: 'details_too_large' }] }, { status: 422, headers: { 'Cache-Control': 'no-store' } });
    }
    // One payment per order: the card session is settled before the order exists and takes a seat.
    for (const [id, session] of cards) {
      const waiting = await releaseCheckoutSession(db, session, false, id);
      if (waiting) return NextResponse.json({
        error: waiting.error, code: waiting.code,
        cardSession: waiting.status === 409 && user ? session : undefined,
      }, { status: waiting.status, headers: { 'Cache-Control': 'no-store' } });
    }
    // Counted last, so a form that fails a check uses up nobody's allowance.
    const network = await getRateLimitIdentifier();
    for (const identifier of [email, ...(typeof buyer.nip === 'string' && buyer.nip ? [buyer.nip] : [])]) {
      const key = createHash('sha256').update(identifier).digest('hex');
      if (!await checkIdentityRateLimit('bank_transfer_identity', key, network, TRANSFER_IDENTITY_LIMITS, TRANSFER_IDENTITY_WINDOW_MINUTES)) return fail('Too many orders', 429);
    }
    await storeCheckoutAttribution(db, [attributionRef], body.attribution, await attributionRequestContext(request.headers));
    const placed = await db.rpc('bank_transfer_order', { p_order: order as unknown as Json, p_lines: lines as unknown as Json });
    if (placed.error?.message === SALE_UNITS_CODE) {
      return NextResponse.json(saleUnitsRefusal(Number(placed.error.details)), { status: 409, headers: { 'Cache-Control': 'no-store' } });
    }
    if (placed.error) return fail(placed.error.code === 'P0429' ? 'Unpaid order limit reached' : 'Order placement failed', placed.error.code === 'P0429' ? 429 : placed.error.code === 'P0409' ? 409 : 400);
    const result = placed.data as { transaction_id: string; order_number: number; amount: number; currency: string; dueAt: string; releaseAt: string | null; transfer: Json };
    after(async () => {
      await issueInvoiceForTransaction(result.transaction_id, { client: db });
      await sendOrderNotice(db, result.transaction_id, 'placed');
      // An issued invoice keeps a seat until the payment term (DB trigger); announce it, the reservation job recovers failures.
      try { await dispatchTransferEvent(db, result.transaction_id, 'order.invoice_issued'); } catch { console.error('[bank-transfer] Invoice event awaiting recovery:', result.transaction_id); }
    });
    try { await dispatchTransferEvent(db, result.transaction_id, 'order.placed'); }
    catch { console.error('[bank-transfer] Event awaiting recovery:', result.transaction_id); }
    return NextResponse.json({ orderId: result.transaction_id, orderNumber: result.order_number, amount: result.amount,
      currency: result.currency, dueAt: result.dueAt, releaseAt: result.releaseAt ?? null, transfer: result.transfer, token: signToken(result.transaction_id) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return fail(error instanceof ApiPayloadTooLargeError ? 'Request too large' : 'Order unavailable', error instanceof ApiPayloadTooLargeError ? 413 : 500);
  }
}
