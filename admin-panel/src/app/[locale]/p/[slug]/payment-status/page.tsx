import { productUrl } from '@/lib/utils/product-urls';
import { localizeProduct } from '@/lib/products/localized-read';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getPublicBaseUrl } from '@/lib/utils/canonical-url';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import PaymentStatusView from './components/PaymentStatusView';
import { verifyPaymentSession, verifyPaymentIntent, OtoInfo, mapVerifiedPaymentToStatus } from '@/lib/payment/verify-payment';
import { paidPurchase } from '@/lib/payment/paid-purchase';
import { buildOtoRedirectUrl, buildSuccessRedirectUrl, hasHideBumpParam } from '@/lib/payment/oto-redirect';
import { buildPostCheckoutMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';
import { purchaseEventMail } from '@/lib/events/mail';
import { sendTrustedMagicLink } from '@/lib/auth/magic-link/request';
import { deviceLinkMatch, orderDeviceBinding } from '@/lib/auth/magic-link/device-binding';
import { buyerOrderLocale } from '@/lib/auth/magic-link/payment-ref';
import { sealOfferTicket } from '@/lib/payment/offer-prefill';
import { wasPostCheckoutMailAttempted, wasPostCheckoutMailSent } from '@/lib/auth/magic-link/retry';
import { maskEmail } from '@/lib/utils/mask-email';
import { getSellfBaseUrl } from '@/lib/embed/checkout-embed';
import { grantFreeProductAccess } from '@/lib/services/free-product-access';
import { isMaintenanceActive } from '@/lib/maintenance/guard';
import { resolveSafeRedirectPath } from '@/lib/validations/redirect';
import { isStripeReference } from '@/lib/payment/stripe-reference';
import { checkRateLimit } from '@/lib/rate-limiting';
import { PaymentStatus } from './types';

/** How long after payment an order without a device hash still forwards the buyer's details. */
const FIRST_RETURN_MS = 60 * 60 * 1000;
/** How long after payment the page sends the sign-in link by itself: the sent marker is kept this long. */
const AUTO_SEND_MS = 7 * 24 * 60 * 60 * 1000;

interface PageProps {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{
    session_id?: string;
    payment_intent?: string;
    success_url?: string;
    offer_declined?: string;
  }>;
}

export default async function PaymentStatusPage({ params, searchParams }: PageProps) {
  const resolvedParams = await params;
  const t = await getTranslations({ locale: resolvedParams.locale, namespace: 'paymentStatus' });
  const resolvedSearchParams = await searchParams;

  const { session_id, payment_intent } = resolvedSearchParams;
  const isStripePayment = !!(session_id || payment_intent); // Has session_id or payment_intent = paid product

  const supabase = await createClient();

  // Get authenticated user (optional for guest purchases)
  const { data: { user } } = await supabase.auth.getUser();
  // For free products, user must be logged in
  if (!isStripePayment && !user) {
    redirect('/login');
  }

  // Only a well-formed id reaches Stripe, 120 times a minute per address (the page refreshes every 3 s).
  // Over the limit a paying buyer sees "processing" and the page keeps refreshing, never an error.
  const validReference = isStripeReference(session_id || payment_intent);
  if (validReference && !(await checkRateLimit('payment_status_page', 120, 1))) {
    return (
      <PaymentStatusView
        product={{ id: '', name: '', slug: resolvedParams.slug, description: '', icon: '', price: 0, currency: '' }}
        accessGranted={false}
        errorMessage=""
        paymentStatus="processing"
        autoRefresh
      />
    );
  }

  const verification = isStripePayment && !validReference
    ? { status: undefined, error: 'Invalid session ID', error_code: 'INVALID_SESSION' as const, metadata: undefined }
    : session_id
      ? await verifyPaymentSession(session_id, user)
      : payment_intent ? await verifyPaymentIntent(payment_intent, user) : null;
  const verifiedProductId = verification && !verification.error && (
    ('payment_status' in verification && verification.status === 'complete' && ['paid', 'refunded', 'disputed', 'no_payment_required'].includes(verification.payment_status ?? '')) || verification.status === 'succeeded'
  ) ? verification.metadata?.product_id : null;
  const productClient = typeof verifiedProductId === 'string' ? createAdminClient() : supabase;
  // Paid receipts use the verified order's product; the public catalogue keeps its visibility rules.
  let productQuery = productClient
    .from('products')
    .select('id, name, slug, description, icon, price, currency, allow_custom_price, custom_price_min')
    .eq('slug', resolvedParams.slug);
  if (typeof verifiedProductId === 'string') productQuery = productQuery.eq('id', verifiedProductId);
  const { data: product, error: productError } = await productQuery.single();

  if (productError || !product) {
    redirect('/');
  }

  // Opened without a payment, the page shows access the visitor holds; a new claim is made on the product page.
  let claimRefused = false;
  if (!isStripePayment && user) {
    const { data: held } = await supabase.from('user_product_access').select('access_expires_at')
      .eq('user_id', user.id).eq('product_id', product.id).maybeSingle();
    if (!held || (held.access_expires_at && new Date(held.access_expires_at) <= new Date())) {
      if (!(await isMaintenanceActive())) redirect(`/${resolvedParams.locale}/p/${encodeURIComponent(resolvedParams.slug)}`);
      claimRefused = true;
    }
  }

  // Verify payment with Stripe and determine status
  let accessGranted = false;
  let errorMessage = '';
  let paymentStatus: PaymentStatus = 'processing'; // processing, completed, failed, expired, guest_purchase, magic_link_sent
  let customerEmail = '';
  let purchaseSessionId = session_id;
  let otoInfo: OtoInfo | undefined = undefined;
  let paidAt: Date | null = null;

  try {
    if (isStripePayment && session_id) {
      // Handle paid product with Stripe Checkout Session (embedded checkout flow)
      const result = verification as Awaited<ReturnType<typeof verifyPaymentSession>>;
      customerEmail = user && result.payment_status !== 'paid' && result.metadata?.user_id !== user.id ? '' : result.customer_email || '';
      paidAt = result.created ? new Date(result.created * 1000) : null;
      // Subscription receipts are stored under invoice IDs, not Checkout Session IDs.
      if (result.scenario === 'subscription_guest') purchaseSessionId = undefined;

      // Capture OTO info (both active and skipped)
      if (result.oto_info?.has_oto || result.oto_info?.reason) {
        otoInfo = result.oto_info;
      }

      if (result.status === 'expired') {
        paymentStatus = 'expired';
        errorMessage = 'Payment session has expired. Please try again.';
      } else if (result.status === 'complete' && (result.payment_status === 'paid' || result.payment_status === 'refunded' || result.payment_status === 'disputed')) {
        const mapped = mapVerifiedPaymentToStatus(result);
        paymentStatus = mapped.paymentStatus;
        accessGranted = mapped.accessGranted;
        errorMessage = mapped.errorMessage;
      } else if (result.error) {
        errorMessage = t(result.error_code === 'INVALID_SESSION' ? 'invalidSession' : 'verificationFailed');
        paymentStatus = 'failed';
      } else if (result.declined) {
        errorMessage = t('paymentDeclined');
        paymentStatus = 'failed';
      } else {
        paymentStatus = 'processing';
      }
    } else if (isStripePayment && payment_intent) {
      // Handle Payment Intent flow (custom payment form)
      const result = verification as Awaited<ReturnType<typeof verifyPaymentIntent>>;
      customerEmail = result.customer_email || '';
      paidAt = result.created ? new Date(result.created * 1000) : null;

      // Capture OTO info (both active and skipped)
      if (result.oto_info?.has_oto || result.oto_info?.reason) {
        otoInfo = result.oto_info;
      }

      if (result.status === 'succeeded') {
        const mapped = mapVerifiedPaymentToStatus(result);
        paymentStatus = mapped.paymentStatus;
        accessGranted = mapped.accessGranted;
        errorMessage = mapped.errorMessage;
      } else if (result.error) {
        errorMessage = t(result.error_code === 'INVALID_SESSION' ? 'invalidSession' : 'verificationFailed');
        paymentStatus = 'failed';
      } else if (result.declined) {
        errorMessage = t('paymentDeclined');
        paymentStatus = 'failed';
      } else {
        paymentStatus = 'processing';
      }
    } else {
      // Handle free product (no session_id and no payment_intent) - user must be logged in
      if (!user) {
        redirect('/login');
      }

      customerEmail = user.email || '';

      // With access held this gives nothing new and only returns the follow-up offer.
      const freeAccessResult = claimRefused ? null : await grantFreeProductAccess(supabase, createAdminClient(), {
        product: { id: product.id, slug: resolvedParams.slug },
        user: { id: user.id, email: customerEmail },
        locale: resolvedParams.locale === 'pl' ? 'pl' : 'en',
      });

      if (freeAccessResult?.accessGranted) {
        accessGranted = true;
        paymentStatus = 'completed';
        if (freeAccessResult.otoInfo) {
          otoInfo = freeAccessResult.otoInfo as unknown as OtoInfo;
        }
      } else {
        paymentStatus = 'failed';
        errorMessage = claimRefused ? t('freeAccessMaintenance') : 'Failed to grant access to free product';
      }
    }
  } catch (err) {
    console.error('[payment-status] Verification error:', err);
    paymentStatus = 'failed';
    errorMessage = 'An error occurred while verifying payment status';
  }

  // The after-purchase address is read only once the payment or the access is confirmed.
  const { data: delivery } = accessGranted || paymentStatus === 'magic_link_sent'
    ? await createAdminClient().from('products').select('success_redirect_url, pass_params_to_redirect').eq('id', product.id).single()
    : { data: null };

  // The URL carries the order id and travels in links and history (verify-payment shows such a caller no
  // buyer details): the first return from payment sends the sign-in link, later visits only offer the
  // resend, and a visitor who is not signed in sees a masked address (E3-B10, C-U7).
  const linkAlreadySent = paymentStatus === 'magic_link_sent' && !!customerEmail && !!paidAt
    && await wasPostCheckoutMailSent(customerEmail, product.slug, paidAt);
  const autoSend = !linkAlreadySent && !!paidAt && Date.now() - paidAt.getTime() <= AUTO_SEND_MS;
  const isSignedInBuyer = !!user?.email && !!customerEmail && user.email.toLowerCase() === customerEmail.toLowerCase();
  const maskShownEmail = !isSignedInBuyer && !!customerEmail;
  // The buyer's address and name go on to the offer or thank-you URL only in the buyer's own browser:
  // signed in, or holding the device cookie saved with the order. An order without that hash (embed on a
  // seller's page, older orders) forwards on the first return, within 60 minutes of payment: once a link
  // for this purchase was attempted in any state (sent, queued, refused), a visitor may be replaying the URL.
  const orderColumn = session_id ? 'session_id' : 'stripe_payment_intent_id';
  const { data: order } = isStripePayment && customerEmail && !isSignedInBuyer
    ? await createAdminClient().from('payment_transactions').select('created_at')
      .eq(orderColumn, session_id ?? payment_intent!).limit(1).maybeSingle()
    : { data: null };
  // The mode saved with the order, not the product's current one, decides what the buyer is told.
  const { data: paid } = isStripePayment
    ? await createAdminClient().from('payment_transactions').select('sales_mode')
      .eq(orderColumn, session_id ?? payment_intent!).limit(1).maybeSingle()
    : { data: null };
  const orderedAt = order?.created_at ? new Date(order.created_at) : paidAt;
  const binding = orderDeviceBinding(verification?.metadata);
  const isFirstReturn = async () => !!paidAt && !!orderedAt && Date.now() - orderedAt.getTime() <= FIRST_RETURN_MS
    && !(await wasPostCheckoutMailAttempted(customerEmail, product.slug, paidAt));
  const forwardBuyerDetails = isSignedInBuyer || (!!customerEmail && (binding
    ? deviceLinkMatch(binding, await headers()) === 'bound'
    : await isFirstReturn()));
  const forwardedEmail = forwardBuyerDetails ? customerEmail || undefined : undefined;

  // Calculate Funnel/OTO Redirect URL.
  // OTO flow: when an active offer is present and the buyer doesn't already
  // own the upsell product, we ALWAYS redirect server-side to the OTO
  // checkout. The offer checkout itself carries the
  // countdown and the decline button, so the buyer never sees a separate
  // offer page (one fewer click + one fewer URL hop).
  const renewal = verification?.metadata?.sellf_renewal === 'true';
  let finalRedirectUrl = renewal && accessGranted ? productUrl(product.slug, resolvedParams.locale) : undefined;

  if (!renewal && resolvedSearchParams.offer_declined !== '1' && (accessGranted || paymentStatus === 'magic_link_sent') && otoInfo?.has_oto && otoInfo.oto_product_slug) {
    // Skip the funnel entirely if the buyer already owns the upsell product.
    let customerHasOtoAccess = false;

    if (otoInfo.oto_product_id && customerEmail) {
      const { data: existingUser } = await supabase
        .from('users')
        .select('id')
        .eq('email', customerEmail)
        .maybeSingle();

      if (existingUser) {
        const { data: existingOtoAccess } = await supabase
          .from('user_product_access')
          .select('id, access_expires_at')
          .eq('user_id', existingUser.id)
          .eq('product_id', otoInfo.oto_product_id)
          .maybeSingle();

        if (existingOtoAccess) {
          const expiresAt = existingOtoAccess.access_expires_at
            ? new Date(existingOtoAccess.access_expires_at)
            : null;
          customerHasOtoAccess = !expiresAt || expiresAt > new Date();
        }
      }
    }

    // Pull the signed-in buyer's full name from the source transaction so the upsell
    // checkout pre-fills it. Buyers do not read order metadata themselves.
    let customerName: string | undefined;
    if (user && forwardBuyerDetails && (session_id || payment_intent)) {
      const txQuery = createAdminClient()
        .from('payment_transactions')
        .select('metadata')
        .eq('user_id', user.id)
        .limit(1);
      const { data: txRow } = session_id
        ? await txQuery.eq('session_id', session_id).maybeSingle()
        : await txQuery.eq('stripe_payment_intent_id', payment_intent!).maybeSingle();

      const meta = (txRow?.metadata ?? {}) as Record<string, unknown>;
      const nameFromMeta = typeof meta.full_name === 'string' && meta.full_name.trim().length > 0
        ? meta.full_name
        : typeof meta.fullName === 'string' && meta.fullName.trim().length > 0
          ? meta.fullName
          : undefined;
      customerName = nameFromMeta;
    }

    if (!customerHasOtoAccess) {
      const otoRedirect = buildOtoRedirectUrl({
        locale: resolvedParams.locale,
        otoProductSlug: otoInfo.oto_product_slug!,
        couponCode: otoInfo.coupon_code,
        baseUrl: getPublicBaseUrl(),
        hideBump: hasHideBumpParam(delivery?.success_redirect_url),
        passParams: delivery?.pass_params_to_redirect || false,
        sourceProductId: product.id,
        sessionId: session_id,
        downsellCouponCode: otoInfo.downsell_code,
        downsellProductSlug: otoInfo.downsell_product_slug,
      });

      if (!otoRedirect.hasAllRequiredParams) {
        console.warn('OTO Redirect missing params:', otoRedirect.missingParams, '- OTO countdown may not work');
      }

      // Guest gets magic link sent server-side before we redirect into the funnel.
      // Trusted path: paymentStatus === 'magic_link_sent' is only reached after
      // verify-payment confirmed the Stripe session/intent, so no additional
      // captcha check is needed here — still per-email rate limited, since this
      // page can be reloaded any number of times with the same session_id.
      if (paymentStatus === 'magic_link_sent' && customerEmail && autoSend && verification) {
        const buyerLocale = await buyerOrderLocale(verification);
        const magicResult = await sendTrustedMagicLink({
          deviceBinding: orderDeviceBinding(verification.metadata),
          visitorRequest: true,
          retry: 'post_checkout',
          email: customerEmail,
          data: await purchaseEventMail(customerEmail, product.id, purchaseSessionId, payment_intent, buyerLocale),
          redirectTo: buildPostCheckoutMagicLinkRedirect({
            origin: getSellfBaseUrl(),
            productSlug: product.slug,
            locale: buyerLocale,
            sessionId: session_id,
            paymentIntentId: payment_intent,
          }),
        });
        if (!magicResult.ok) {
          console.error('[payment-status] Magic link send failed pre-OTO, code:', magicResult.code);
        }
      }

      // The buyer's data and the way back reach the offer checkout in a cookie, not in its address.
      const offer = new URL(otoRedirect.url);
      const lasts = (until?: string) => Math.max(60, Math.round((until ? new Date(until).getTime() - Date.now() : 15 * 60_000) / 1000));
      const ticket = sealOfferTicket({
        to: `${offer.pathname}${offer.search}`,
        offers: [
          { slug: otoInfo.oto_product_slug, maxAge: lasts(otoInfo.expires_at) },
          ...(otoInfo.downsell_product_slug ? [{ slug: otoInfo.downsell_product_slug, maxAge: lasts(otoInfo.downsell_expires_at) }] : []),
        ],
        buyer: {
          email: forwardedEmail,
          name: customerName,
          back: `/${resolvedParams.locale}/p/${product.slug}/payment-status?${new URLSearchParams({ ...(session_id ? { session_id } : {}), ...(payment_intent ? { payment_intent } : {}), offer_declined: '1' })}`,
        },
      });

      redirect(ticket ? new URL(`/api/oto/continue?t=${ticket}`, getPublicBaseUrl()).toString() : otoRedirect.url);
    }
  }

  // Redirect logic:
  // 1. OTO active -> handled above via redirect()
  // 2. OTO skipped (user owns product) -> NO redirect
  // 3. No OTO -> use success_redirect_url

  // Include magic_link_sent as a success scenario (guest purchase)
  const isSuccessfulPayment = (accessGranted && paymentStatus === 'completed') || paymentStatus === 'magic_link_sent';

  if (isSuccessfulPayment && !renewal && resolvedSearchParams.offer_declined !== '1') {
    // Check if OTO was configured but skipped (user already owns the product)
    const otoWasSkipped = otoInfo?.reason === 'already_owns_oto_product';

    if (otoWasSkipped) {
      // OTO was skipped (user owns product) - no redirect
    } else {
      const overrideRedirectUrl = resolvedSearchParams.success_url
        ? resolveSafeRedirectPath(resolvedSearchParams.success_url)
        : null;
      const targetUrl = overrideRedirectUrl || delivery?.success_redirect_url;

      if (targetUrl) {
        const redirectResult = buildSuccessRedirectUrl({
          targetUrl,
          baseUrl: getPublicBaseUrl(),
          passParams: delivery?.pass_params_to_redirect || false,
          customerEmail: forwardedEmail,
          productId: product.id,
          sessionId: session_id,
          additionalParams: resolvedSearchParams as Record<string, string | undefined>
        });

        finalRedirectUrl = redirectResult.url;
      }
    }
  }

  // The amount and the stored session go to the buyer's own browser only. Without a payment nothing was charged.
  const purchase = !isSuccessfulPayment || !forwardBuyerDetails ? undefined : isStripePayment
    ? await paidPurchase(createAdminClient(), { sessionId: session_id, paymentIntentId: payment_intent },
      (verification ?? {}) as Parameters<typeof paidPurchase>[2])
    : { value: 0, currency: product.currency };

  return (
    <PaymentStatusView
      product={await localizeProduct({ ...product, description: product.description ?? '', icon: product.icon ?? '' }, resolvedParams.locale)}
      accessGranted={accessGranted}
      paymentStatus={paymentStatus}
      errorMessage={errorMessage}
      customerEmail={maskShownEmail ? maskEmail(customerEmail) : customerEmail}
      customerEmailMasked={maskShownEmail}
      managedSale={paid?.sales_mode === 'managed'}
      autoSendMagicLink={autoSend}
      autoRefresh={paymentStatus === 'processing'}
      sessionId={session_id}
      paymentIntentId={payment_intent}
      redirectUrl={finalRedirectUrl}
      purchase={purchase}
    />
  );
}
