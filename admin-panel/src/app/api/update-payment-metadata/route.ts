import { NextRequest, NextResponse } from 'next/server';
import { validateOrderFieldValues } from '@/lib/license-keys/order-field-values';
import { z } from 'zod';
import { refreshCheckoutConsent } from '@/lib/attribution/store';
import { validateCheckoutModules } from '@/lib/checkout-modules/validate';
import { ORDER_DETAILS_TOO_LARGE_SQLSTATE } from '@/lib/checkout-modules/order-details';
import { annotateViesStatus } from '@/lib/validation/vies';
import type { ViesStatus } from '@/lib/validation/vies';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import { getStripeServer } from '@/lib/stripe/server';
import { checkRateLimit, checkRateLimitForIdentifier, getRateLimitIdentifier } from '@/lib/rate-limiting';
import { CHECKOUT_EXPIRED } from '@/lib/checkout/request-error';
import { holdCheckout, saleUnitsRefusal } from '@/lib/checkout/holds';
import { couponBudgetSpent, recordRejectedCouponAttempt } from '@/lib/coupons/rejection-limit';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { isAllowedOrigin } from '@/lib/security/origin-match';
import { assertStripeObjectOwnership } from '@/lib/api/ownership';
import { checkRenewal } from '@/lib/orders/renewal-checkout';
import { checkoutExpirationProblem, expireBoundCheckoutSession, guestPaymentAtPay } from '@/lib/stripe/checkout-expiration';
import { verifyCheckoutBinding } from '@/lib/security/checkout-binding';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import { prepareBuyerTaxIdentity } from '@/lib/stripe/buyer-tax-check';
import { shouldShowTosCheckbox } from '@/lib/checkout/tos-display';
import { eligibleTrialDays } from '@/lib/subscriptions/trial';
import { buyerEmailProblem } from '@/lib/checkout/buyer-email';
import { shouldForwardTaxIdentityToStripe, taxCountry } from '@/lib/checkout/invoice-form-logic';
import {
  validateCustomFieldDefinitions,
} from '@/lib/validations/custom-checkout-fields';
import type { CustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import type { Json } from '@/types/database';
import { consentGroups, DELIVERY_CONSENT_CODE, hasConsent } from '@/lib/orders/delivery-consent';
import { consentRecord, DELIVERY_CONSENT_PRODUCT_COLUMNS, localizedConsentProducts, orderConsentProducts } from '@/lib/orders/delivery-consent-server';
import { buildBuyerDetails, BUYER_FULL_NAME_MAX_LENGTH } from '@/lib/payment/buyer-details';
import type { BuyerDetails } from '@/lib/payment/buyer-details';
import { invoiceSectionFromFlatFields, invoiceSectionSchema, validateInvoiceBuyer, validateInvoiceSection } from '@/lib/checkout/invoice-section';
import { readInvoiceRecipientEnabled } from '@/lib/checkout/invoice-recipient-setting';
import { saveOrderRecipient, toStoredRecipient } from '@/lib/payment/order-recipient';
import type { StoredRecipient } from '@/lib/payment/order-recipient';

/**
 * POST /api/update-payment-metadata
 *
 * Updates Payment Intent or Checkout Session metadata with invoice/company data
 * before the payment is confirmed.
 *
 * SECURITY:
 * - CORS protection: only same-origin requests allowed
 * - Rate limiting: 10 requests per minute per IP (higher than GUS because this is critical for payment flow)
 *
 * This is necessary because the payment object is created before
 * the user fills in invoice details.
 */
export async function POST(request: NextRequest) {
  try {
    // 1. CORS Protection - Only allow same-origin requests
    const origin = request.headers.get('origin');
    const referer = request.headers.get('referer');

    // Use SITE_URL (server-side runtime env) — NEXT_PUBLIC_SITE_URL is baked at build time
    const allowedOrigins = [
      getCanonicalOriginOrNull(),
    ].filter(Boolean);

    // Reject if no allowed origins configured — empty SITE_URL means origin check is meaningless
    if (allowedOrigins.length === 0) {
      console.error('[update-payment-metadata] SITE_URL not configured — rejecting request');
      return NextResponse.json(
        { success: false, error: 'Server configuration error' },
        { status: 500 }
      );
    }

    const isValidOrigin = isAllowedOrigin(origin, allowedOrigins as string[]);
    const isValidReferer = isAllowedOrigin(referer, allowedOrigins as string[]);

    if (!isValidOrigin && !isValidReferer) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden - Invalid origin'
        },
        { status: 403 }
      );
    }

    const preview = new URL(request.url).searchParams.get('taxPreview') === '1';
    const sourceOk = preview ? await checkRateLimit('checkout_tax_preview', 20, 1)
      : await checkRateLimit('update_payment_metadata', 5, 1);
    if (!sourceOk) {
      return NextResponse.json(
        { success: false, error: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': '60' } },
      );
    }

    // 3. Parse and validate request
    const {
      moduleValues,
      omitTaxId,
      consent,
      email,
      locale,
      clientSecret,
      bindingToken,
      productId,
      firstName,
      lastName,
      fullName, // New field - if provided, split into first/last name
      termsAccepted,
      needsInvoice,
      nip,
      companyName,
      address,
      city,
      postalCode,
      country,
      // Phase 3a: submit-time values for products.custom_checkout_fields.
      // Validated with requireAll=true so required fields must be filled
      // before checkout.confirm() is allowed to proceed.
      customFieldValues,
      // Tip jar: the supporter agrees to have their first name on the public list.
      showSupporterName,
      // Invoice section of the standard checkout; when present it replaces the flat fields above.
      invoice,
      // Ticked consent fields: [{ text, productIds }].
      deliveryConsent,
    } = await readJsonBody<any>(request);

    if (!clientSecret) {
      return NextResponse.json(
        { success: false, error: 'Client secret is required' },
        { status: 400 }
      );
    }

    if (typeof bindingToken !== 'string' || !bindingToken) {
      return NextResponse.json(
        { success: false, error: 'Missing binding token' },
        { status: 403 }
      );
    }

    if (typeof productId !== 'string' || !productId) {
      return NextResponse.json(
        { success: false, error: 'Missing productId' },
        { status: 400 }
      );
    }

    const stripeObjectId = clientSecret.split('_secret_')[0];
    const isPaymentIntent = /^pi_[a-zA-Z0-9]+$/.test(stripeObjectId);
    const isCheckoutSession = /^cs_(test|live)_[a-zA-Z0-9]+$/.test(stripeObjectId);

    if (!isPaymentIntent && !isCheckoutSession) {
      return NextResponse.json(
        { success: false, error: 'Invalid payment object format' },
        { status: 400 }
      );
    }

    const userClient = await createClient();
    const { data: { user: sessionUser } } = await userClient.auth.getUser();
    const sessionUserId = sessionUser?.id ?? null;

    // Verify HMAC binding. The token is computed at session-creation time
    // over (stripe_object_id, user_id, product_id) with a server secret;
    // a leaked clientSecret alone is no longer enough to mutate metadata.
    const renewal = bindingToken.startsWith('r.') ? bindingToken.split('.')[1] : undefined;
    const bindingOk = verifyCheckoutBinding(bindingToken, {
      renewal,
      stripeObjectId,
      userId: sessionUserId,
      productId,
    });
    if (!bindingOk) {
      return NextResponse.json(
        { success: false, error: 'Forbidden' },
        { status: 403 },
      );
    }

    const checkoutConfig = await getCheckoutConfig();
    const stripeTax = shouldForwardTaxIdentityToStripe(checkoutConfig.tax_mode);
    if (preview) {
      const parsed = invoiceSectionSchema.safeParse(invoice);
      if (!stripeTax || !parsed.success || !parsed.data.want) return NextResponse.json({ taxId: null });
      const { party } = validateInvoiceBuyer(parsed.data.buyer, parsed.data.mode);
      const tax = await prepareBuyerTaxIdentity(await getStripeServer(), { country: party.country, taxId: party.nip });
      return NextResponse.json({ taxId: tax.taxId });
    }
    if (shouldShowTosCheckbox(checkoutConfig.collect_terms_of_service, !sessionUser) && termsAccepted !== true) {
      return NextResponse.json({ success: false, error: 'Terms acceptance required' }, { status: 400 });
    }
    // The order is placed for this address, so it is checked here, on every save, with no
    // per-address limit: a public endpoint cannot keep a buyer from paying.
    const emailProblem = await buyerEmailProblem(sessionUser?.email ?? email);
    if (emailProblem) {
      return NextResponse.json(
        { success: false, error: emailProblem.message, code: 'invalid_email', detail: emailProblem.detail },
        { status: 400 },
      );
    }
    const stripe = await getStripeServer();
    const localeMetadata: Record<string, string> = locale === 'pl' || locale === 'en' ? { locale } : {};
    // An unchecked box sends an empty value, which removes an earlier choice in Stripe.
    const consentMetadata: Record<string, string> = typeof showSupporterName === 'boolean'
      ? { show_supporter_name: showSupporterName ? 'true' : '' } : {};

    let stripeMetadata: Record<string, string> = {};
    let productIdFromStripe: string | null = null;
    let isSubscription = false;
    let sessionExpiresAt: number | null = null;
    let stripeTaxCustomerId: string | null = null;
    // Stripe keeps the address a Checkout Session was opened with; the buyer cannot change it.
    let sessionEmail: string | null = null;

    const tooManyRequests = () =>
      NextResponse.json(
        { success: false, error: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': '60' } },
      );

    const enforcePerOwnerLimit = async (
      ownerId: string | null,
    ): Promise<Response | null> => {
      if (!ownerId) return null;
      const ok = await checkRateLimitForIdentifier(
        'update_payment_metadata_user',
        10,
        5,
        `user:${ownerId}`,
      );
      return ok ? null : tooManyRequests();
    };

    if (isCheckoutSession) {
      const session = await stripe.checkout.sessions.retrieve(stripeObjectId);
      if (session?.status === 'expired') {
        return NextResponse.json({ success: false, ...CHECKOUT_EXPIRED }, { status: 409 });
      }
      if (!session || session.status !== 'open') {
        return NextResponse.json(
          { success: false, error: 'Checkout session is not in a modifiable state' },
          { status: 400 }
        );
      }
      const ownership = assertStripeObjectOwnership(session.metadata ?? null, sessionUserId);
      if (ownership) return ownership;

      isSubscription = session.mode === 'subscription';
      productIdFromStripe = (session.metadata?.product_id as string) || null;
      const sessionOwnerId = (session.metadata?.user_id as string | undefined) || null;
      const limited = await enforcePerOwnerLimit(sessionOwnerId);
      if (limited) return limited;

      stripeMetadata = session.metadata ?? {};
      sessionExpiresAt = session.expires_at;
      // A subscription can carry a Customer instead of customer_email.
      sessionEmail = session.customer_email || (session.customer && session.metadata?.email) || null;
      stripeTaxCustomerId = typeof session.customer === 'string' ? session.customer : session.customer?.id ?? null;
    } else {
      const pi = await stripe.paymentIntents.retrieve(stripeObjectId);
      if (!pi || !['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(pi.status)) {
        return NextResponse.json(
          { success: false, error: 'Payment intent is not in a modifiable state' },
          { status: 400 }
        );
      }
      const ownership = assertStripeObjectOwnership(pi.metadata ?? null, sessionUserId);
      if (ownership) return ownership;

      isSubscription = pi.metadata?.product_type === 'subscription' && !!pi.metadata.subscription_id;
      productIdFromStripe = (pi.metadata?.product_id as string) || null;
      const piOwnerId = (pi.metadata?.user_id as string | undefined) || null;
      const limited = await enforcePerOwnerLimit(piOwnerId);
      if (limited) return limited;

      stripeMetadata = pi.metadata ?? {};
      stripeTaxCustomerId = typeof pi.customer === 'string' ? pi.customer : pi.customer?.id ?? null;
    }

    if (productIdFromStripe !== productId) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    // A guest's session may have been opened before the address was known; the trial is one per buyer.
    if (isSubscription && stripeMetadata.trial_days && !await eligibleTrialDays(
      { id: productId, product_type: 'subscription', allow_custom_price: false, trial_days: Number(stripeMetadata.trial_days) },
      { userId: sessionUserId, email: sessionUser?.email ?? email, stripeCustomerId: stripeTaxCustomerId },
    )) {
      return NextResponse.json({ success: false, error: 'The free trial of this product has already been used', code: 'trial_used' }, { status: 409 });
    }
    const { data: productRow, error: productRowError } = await createAdminClient().from('products')
      .select(`checkout_profile, currency, sale_quantity_limit, ${DELIVERY_CONSENT_PRODUCT_COLUMNS}`).eq('id', productId).single();
    if (productRowError || !productRow) return NextResponse.json({ success: false, error: 'Product not found' }, { status: 404 });
    const profileProduct: { checkout_profile: unknown; currency: string; sale_quantity_limit?: number | null } | null = isSubscription ? null : productRow;
    // Which consent the order needs is read from the saved order, never from the request.
    const consentLocale = locale === 'pl' ? 'pl' : 'en';
    const ordered = isSubscription ? [] : await orderConsentProducts(createAdminClient(), isCheckoutSession ? 'session_id' : 'stripe_payment_intent_id', stripeObjectId);
    const consentNeeded = consentGroups(localizedConsentProducts(ordered.length ? ordered : [productRow], consentLocale), consentLocale);
    if (!hasConsent(consentNeeded, deliveryConsent)) {
      return NextResponse.json({ success: false, error: 'Consent required', code: DELIVERY_CONSENT_CODE, deliveryConsent: consentNeeded }, { status: 400 });
    }
    /** Saved last, over what an earlier "Pay" of this session left. */
    const saveDeliveryConsent = async () => {
      const admin = createAdminClient();
      const record = consentRecord(consentNeeded, consentLocale);
      if (isSubscription) {
        if (!record.required) return true;
        const { error } = await admin.from('subscription_checkout_fields').upsert({
          reference: stripeMetadata.sf_attr_ref ?? stripeMetadata.subscription_id ?? stripeObjectId,
          stripe_object_id: stripeObjectId, product_id: productId, user_id: sessionUserId, delivery_consent: record as unknown as Json,
          custom_field_values: customFieldsToSave ?? {},
        }, { onConflict: 'reference' });
        return !error;
      }
      // Elements may have opened before the guest typed an address. Stripe keeps a prefilled one.
      const guestEmail = isCheckoutSession && !sessionUserId && !sessionEmail && typeof email === 'string'
        ? email.trim().toLowerCase() : null;
      const update = admin.from('payment_transactions').update({
        delivery_consent: record as unknown as Json,
        ...(guestEmail ? { customer_email: guestEmail } : {}),
      }).match({ [isCheckoutSession ? 'session_id' : 'stripe_payment_intent_id']: stripeObjectId, status: 'pending' });
      if (!record.required && !guestEmail) return !(await update).error;
      const { data, error } = await update.select('id');
      return !error && !!data?.length;
    };
    // The rules follow the product configuration on the server, never the shape of the request:
    // a checkout profile validates its modules; every other checkout runs the invoice section,
    // also when an older client sends the flat fields.
    const usesProfile = !isSubscription && profileProduct?.checkout_profile != null;
    const personCountry = taxCountry(country);
    let standard: { buyer: BuyerDetails; metadata: Record<string, string>; recipientToStore: StoredRecipient | null } | null = null;
    if (!usesProfile) {
      if (typeof fullName === 'string' && fullName.trim().length > BUYER_FULL_NAME_MAX_LENGTH) {
        return NextResponse.json({ success: false, error: 'Name is too long', code: 'name_too_long' }, { status: 400 });
      }

      // A subscription has no pending order row to keep a recipient on, so it never takes one.
      const recipientEnabled = !isSubscription && await readInvoiceRecipientEnabled(createAdminClient());
      const section = validateInvoiceSection(
        invoice !== undefined ? invoice : invoiceSectionFromFlatFields({ needsInvoice, nip, companyName, address, city, postalCode, country }),
        { recipientEnabled },
      );
      if (!section.ok) return NextResponse.json({ success: false, errors: section.errors }, { status: 422 });
      const party = section.buyer;
      const buyer = buildBuyerDetails(party
        ? { firstName, lastName, fullName, termsAccepted, needsInvoice: true, buyerType: 'organization', nip: party.nip, companyName: party.company_name, address: party.address, city: party.city, postalCode: party.postal_code, country: party.country }
        : { firstName, lastName, fullName, termsAccepted, needsInvoice: false, buyerType: 'person', country: personCountry }, 'checkout');
      standard = {
        buyer,
        recipientToStore: recipientEnabled ? toStoredRecipient(section.recipient) : null,
        metadata: {
          ...localeMetadata,
          ...consentMetadata,
          first_name: buyer.first_name,
          last_name: buyer.last_name,
          full_name: buyer.full_name,
          terms_accepted: buyer.terms_accepted ? 'true' : '',
          needs_invoice: buyer.needs_invoice ? 'true' : 'false',
          nip: buyer.nip,
          company_name: buyer.company_name,
          address: buyer.address,
          city: buyer.city,
          postal_code: buyer.postal_code,
          country: buyer.country,
        },
      };
    }
    const checkBeforePayment = async () => {
      if (!renewal) return null;
      const admin = createAdminClient();
      const { data: line, error } = await admin.from('payment_line_items')
        .select('unit_price,currency,access_duration_override,payment_transactions!inner(session_id,status,user_id)')
        .eq('payment_transactions.session_id', stripeObjectId).eq('payment_transactions.status', 'pending')
        .eq('payment_transactions.user_id', sessionUserId!).eq('item_type', 'main_product').single();
      if (error || !line?.access_duration_override) return NextResponse.json({ success: false, error: 'Order unavailable' }, { status: 409 });
      const checked = await checkRenewal(productId, {
        shown_unit_price: line.unit_price, currency: line.currency, shown_days: line.access_duration_override,
        access_version: Number(renewal.split(':')[1]),
      }, renewal);
      if (!checked.ok) {
        const closed = await expireBoundCheckoutSession(stripe, admin, { clientSecret, bindingToken });
        const problem = checkoutExpirationProblem(closed);
        if (problem) return NextResponse.json({ success: false, ...problem }, { status: problem.status });
        return NextResponse.json({ success: false, ...checked }, { status: checked.status });
      }
      return null;
    };
    if (sessionUser && isCheckoutSession && !isSubscription && !renewal) {
      const waiting = await guestPaymentAtPay(createAdminClient(), sessionUser, productId, stripeObjectId);
      if (waiting) return NextResponse.json({ success: false, ...waiting }, { status: waiting.status });
    }
    const refusal = await checkBeforePayment();
    if (refusal) return refusal;
    // "Pay" holds the limited code and sale units for this session, until the session ends.
    if (!isSubscription && (stripeMetadata.coupon_id || profileProduct!.sale_quantity_limit != null)) {
      let buyerEmail: string | null = null;
      if (stripeMetadata.coupon_id) {
        const parsed = z.email().max(254).safeParse(
          typeof (sessionEmail ?? sessionUser?.email ?? email ?? stripeMetadata.email) === 'string'
            ? (sessionEmail ?? sessionUser?.email ?? email ?? stripeMetadata.email).trim().toLowerCase() : '',
        );
        if (!parsed.success) return NextResponse.json({ success: false, error: 'Valid email is required' }, { status: 400 });
        buyerEmail = parsed.data;
        if (await couponBudgetSpent(stripeMetadata.coupon_code, { checkout: true })) return tooManyRequests();
      }
      const admin = createAdminClient();
      const { data: line, error: lineError } = await admin.from('payment_line_items')
        .select('quantity, unit_price, payment_transactions!inner(session_id, metadata, base_currency)')
        .eq('payment_transactions.session_id', stripeObjectId).eq('item_type', 'main_product').maybeSingle();
      // A converted line holds the buyer-currency price; holds count in the product currency.
      const order = line?.payment_transactions;
      const baseUnitPrice = order?.base_currency ? (order.metadata as { base_unit_price?: number } | null)?.base_unit_price : undefined;
      let hold;
      try {
        if (lineError) throw new Error(lineError.message);
        // A renewal holds a unit only when its order was placed on a limited promotion.
        const skip = renewal && (order?.metadata as { sellf_renewal_sale?: string } | null)?.sellf_renewal_sale !== 'limited';
        hold = skip ? { ok: true as const } : await holdCheckout(admin, {
          sessionId: isCheckoutSession ? stripeObjectId : null, productId, couponId: stripeMetadata.coupon_id || null,
          quantity: line?.quantity ?? 1, unitPrice: baseUnitPrice ?? line?.unit_price ?? 0, currency: profileProduct!.currency,
          email: buyerEmail ?? (stripeMetadata.email || null), source: await getRateLimitIdentifier(), expiresAt: sessionExpiresAt,
        });
      } catch (error) {
        console.error('[update-payment-metadata] Checkout hold failed:', error instanceof Error ? error.message : error);
        return NextResponse.json({ success: false, error: 'Could not verify the price of this order' }, { status: 503 });
      }
      if (!hold.ok && hold.reason === 'closed') return NextResponse.json({ success: false, ...CHECKOUT_EXPIRED }, { status: 409 });
      // Used up meanwhile. The client re-prices the checkout, so the buyer sees the new total before paying.
      if (!hold.ok && hold.reason === 'sale') return NextResponse.json({ success: false, ...saleUnitsRefusal(hold.left ?? 0) }, { status: 409 });
      if (!hold.ok) {
        await recordRejectedCouponAttempt(stripeMetadata.coupon_code, { checkout: true });
        return NextResponse.json(
          { success: false, error: 'Discount code is no longer available', code: 'coupon_unavailable' },
          { status: 409 },
        );
      }
    }
    let persistCustomFields: () => Promise<Response | null> = async () => null;
    // Validated custom field values; the profile path saves them inside set_payment_order_details.
    let customFieldsToSave: CustomFieldValues | null = null;
    // Phase 3a: validate + persist custom_field_values on the pending row.
    // Definitions come from DB (not the client) so the buyer cannot spoof
    // their own field shape; values from the request body are validated
    // against those definitions with requireAll=true (submit-time gate).
    if (customFieldValues !== undefined || profileProduct?.checkout_profile != null) {
      if (!productIdFromStripe) {
        return NextResponse.json(
          { success: false, error: 'Cannot persist custom field values: payment has no product binding' },
          { status: 400 },
        );
      }

      const admin = createAdminClient();
      const { data: product, error: productError } = await admin
        .from('products')
        .select('custom_checkout_fields')
        .eq('id', productIdFromStripe)
        .single();
      if (productError || !product) {
        return NextResponse.json(
          { success: false, error: 'Product not found' },
          { status: 404 },
        );
      }

      const defs = validateCustomFieldDefinitions(product.custom_checkout_fields ?? []);
      if (!defs.ok) {
        console.error(
          '[update-payment-metadata] product %s has invalid custom_checkout_fields shape:',
          productIdFromStripe,
          defs.errors,
        );
        return NextResponse.json(
          { success: false, error: 'Product checkout configuration is invalid' },
          { status: 500 },
        );
      }

      const valuesResult = validateOrderFieldValues(defs.value, customFieldValues ?? {}, {
        requireAll: true,
      });
      if (!valuesResult.ok) {
        return NextResponse.json(
          { success: false, error: 'Invalid custom field values', details: valuesResult.errors },
          { status: 400 },
        );
      }

      customFieldsToSave = valuesResult.values;
      persistCustomFields = async () => {
        if (isSubscription) {
          const { error } = await admin.from('subscription_checkout_fields').upsert({
            reference: stripeMetadata.sf_attr_ref ?? stripeMetadata.subscription_id ?? stripeObjectId,
            stripe_object_id: stripeObjectId, product_id: productId, user_id: sessionUserId,
            custom_field_values: valuesResult.values,
          }, { onConflict: 'reference' });
          return error ? NextResponse.json({ success: false, error: 'Failed to save custom field values' }, { status: 500 }) : null;
        }
        const sessionId = isCheckoutSession ? stripeObjectId : null;
        const piId = isCheckoutSession ? null : stripeObjectId;
        const matcher = sessionId
          ? { session_id: sessionId }
          : { stripe_payment_intent_id: piId as string };
        const { data: changed, error: updateError } = await admin
          .from('payment_transactions')
          .update({ custom_field_values: valuesResult.values })
          .match({ ...matcher, status: 'pending' })
          .select('id');
        if (updateError) {
          console.error('[update-payment-metadata] failed to persist custom_field_values:', updateError);
          return NextResponse.json(
            { success: false, error: 'Failed to save custom field values' },
            { status: 500 },
          );
        }
        // Answers change only before payment.
        return changed?.length ? null
          : NextResponse.json({ success: false, error: 'Failed to save custom field values', code: 'details_not_saved' }, { status: 409 });
      };
    }

    const finish = async (taxId?: string | null) => {
      const saved = await refreshCheckoutConsent(createAdminClient(), stripeObjectId, stripeMetadata, request.headers, consent);
      if (!saved || !await saveDeliveryConsent()) {
        return NextResponse.json({ success: false, code: 'details_not_saved' }, { status: 503 });
      }
      return await checkBeforePayment() ?? NextResponse.json({ success: true, taxId });
    };

    if (usesProfile) {
      const admin = createAdminClient();
      const product = profileProduct!;
      const result = validateCheckoutModules(product.checkout_profile, moduleValues, {
        locale, currency: product.currency, termsAccepted,
      });
      if (!result.success) return NextResponse.json({ success: false, errors: result.errors }, { status: result.status });
      await annotateViesStatus(result.details);
      const party = result.details.buyer as Record<string, unknown> | undefined;
      // A profile asks for the country of a company only; anyone else is taxed by the account's.
      if (stripeTax && party?.type !== 'organization') {
        const account = sessionUserId
          ? (await admin.from('profiles').select('country').eq('id', sessionUserId).maybeSingle().throwOnError()).data : null;
        if (party) party.country = taxCountry(account?.country);
        else result.details.stripe_tax_country = taxCountry(account?.country);
      }
      const text = (key: string) => typeof party?.[key] === 'string' ? party[key] as string : undefined;
      const tax = stripeTax
        ? await prepareBuyerTaxIdentity(stripe, {
          country: text('country'), taxId: text('nip'),
        }, party?.tax_id_vies as ViesStatus | undefined, omitTaxId === true)
        : null;
      if (tax && party?.nip) party.stripe_tax_id_used = !!tax.taxId;
      if (tax?.vies && party) party.tax_id_vies = tax.vies;
      const rawQuantity = result.quantity;
      const detailsTooLarge = () => NextResponse.json({
        success: false, errors: [{ field: 'moduleValues', code: 'details_too_large' }],
      }, { status: 422 });
      // Custom field values and the MERGED details are saved in one transaction; the database measures
      // order_details || p_details before writing, so this 422 leaves nothing saved.
      const { data: saved, error: saveError } = await admin.rpc('set_payment_order_details', {
        p_details: result.details,
        p_product_id: productId,
        p_quantity: rawQuantity,
        ...(isCheckoutSession ? { p_session_id: stripeObjectId } : { p_payment_intent_id: stripeObjectId }),
        ...(customFieldsToSave ? { p_custom_field_values: customFieldsToSave } : {}),
      });
      if (saveError?.code === ORDER_DETAILS_TOO_LARGE_SQLSTATE) return detailsTooLarge();
      if (saveError) return NextResponse.json({ success: false, error: 'Failed to save order details' }, { status: 500 });
      if (saved !== 1) return NextResponse.json({ success: false, error: 'Checkout quantity has changed', code: 'quantity_snapshot_mismatch' }, { status: 409 });
      const personalFields = new Set([
        'first_name', 'last_name', 'full_name', 'email', 'nip', 'tax_id', 'company_name',
        'address', 'city', 'postal_code', 'country', 'phone', 'buyer', 'recipient',
        'participants', 'participant_emails',
      ]);
      // Only the fields this route owns: personal data is cleared (an empty value removes the key in
      // Stripe) and the locale set. Stripe merges metadata, so the cart keys stay untouched; a copy of
      // them read earlier could roll back a cart version written meanwhile (W219c).
      const profileMetadata: Record<string, string> = {
        ...Object.fromEntries([...personalFields].map(key => [key, ''])),
        ...localeMetadata,
        ...consentMetadata,
      };
      if (isCheckoutSession) await stripe.checkout.sessions.update(stripeObjectId, { metadata: profileMetadata });
      else await stripe.paymentIntents.update(stripeObjectId, { metadata: profileMetadata });
      return await finish(tax?.taxId);
    }
    const { buyer, metadata, recipientToStore } = standard!;
    const customError = await persistCustomFields();
    if (customError) return customError;
    const tax = stripeTax ? await prepareBuyerTaxIdentity(stripe, {
      country: buyer.country, taxId: buyer.nip, address: buyer.address, city: buyer.city, postalCode: buyer.postal_code,
    }, undefined, omitTaxId === true) : null;
    if (tax && isSubscription && isCheckoutSession) metadata.stripe_tax_id_used = String(!!tax.taxId);
    if (isCheckoutSession) await stripe.checkout.sessions.update(stripeObjectId, { metadata });
    else await stripe.paymentIntents.update(stripeObjectId, { metadata });

    if (tax && stripeTaxCustomerId && isSubscription) await tax.apply(stripeTaxCustomerId);

    // The buyer details must be stored with the order before the payment can be confirmed;
    // the checkout form stops on any failure here.
    const detailsNotSaved = (status: number) =>
      NextResponse.json(
        { success: false, error: 'Failed to save buyer details', code: 'details_not_saved' },
        { status },
      );
    try {
      const { data: savedRows, error: saveError } = await createAdminClient().rpc('set_payment_order_buyer', {
        p_buyer: tax && buyer.nip ? { ...buyer, tax_id_vies: tax.vies, stripe_tax_id_used: !!tax.taxId } : buyer,
        ...(isCheckoutSession ? { p_session_id: stripeObjectId } : { p_payment_intent_id: stripeObjectId }),
        p_only_if_missing: false,
      });
      if (saveError) {
        console.error('[update-payment-metadata] failed to persist buyer details:', saveError);
        return detailsNotSaved(500);
      }
      if (!savedRows && !isSubscription) {
        console.error('[update-payment-metadata] no pending payment row for', stripeObjectId);
        return detailsNotSaved(409);
      }
      if (recipientToStore) {
        const saved = await saveOrderRecipient(createAdminClient(), isCheckoutSession ? { session_id: stripeObjectId } : { stripe_payment_intent_id: stripeObjectId }, recipientToStore);
        if (!saved.ok) return detailsNotSaved(500);
      }
    } catch (saveError) {
      console.error('[update-payment-metadata] failed to persist buyer details:', saveError instanceof Error ? saveError.message : 'Unknown error');
      return detailsNotSaved(500);
    }

    return await finish(tax?.taxId);
  } catch (error: any) {
    if (error instanceof ApiPayloadTooLargeError) {
      return NextResponse.json({ success: false, error: 'Request body too large' }, { status: 413 });
    }
    console.error('Error updating payment metadata:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to update payment metadata',
      },
      { status: 500 }
    );
  }
}
