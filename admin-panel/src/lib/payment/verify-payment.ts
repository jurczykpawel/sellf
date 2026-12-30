/**
 * Payment verification utilities
 *
 * SECURITY WARNING: This file contains server-side only code.
 * Contains Service Role keys and must never be executed in the browser.
 * Only use in Server Components and API Routes.
 */

import { getStripeServer } from '@/lib/stripe/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { fulfillStripeOrder } from '@/lib/services/fulfill-paid-order';
import { checkoutOrder, managedBuyer, resolveIntentCheckout } from '@/lib/payment/managed-order';
import { backfillBuyerDetails } from '@/lib/payment/buyer-details';
import { logRejectedPayment } from '@/lib/payment/rejected-payment-log';
import { readCartVersion } from '@/lib/stripe/checkout-session-update';
import { isOwnStripeMarker, isForeignStripeMarker, readStripeInstanceMarker } from '@/lib/stripe/instance-marker';
import { redactEmail } from '@/lib/logger';
import { savedOrderLocale } from '@/lib/webhooks/customer-locale';
import { ORDER_DEVICE_KEY, orderDeviceBinding } from '@/lib/auth/magic-link/device-binding';
import { sanitizeMetadataField } from '@/lib/stripe/security';
import { TAX_ID_MAX_LENGTH } from '@/lib/validation/tax-id';
import type { TablesUpdate } from '@/types/database';
import type Stripe from 'stripe';
import type { User } from '@supabase/supabase-js';

type AdminClient = ReturnType<typeof createAdminClient>;

/** Shape returned by process_stripe_payment_completion_with_bump RPC (JSONB) */
interface PaymentRpcResult {
  transaction_id?: string;
  bump_product_ids?: string[];
  error_kind?: string;
  success: boolean;
  error?: string;
  access_granted?: boolean;
  already_had_access?: boolean;
  requires_login?: boolean;
  is_guest_purchase?: boolean;
  scenario?: string;
  access_expires_at?: string | null;
  send_magic_link?: boolean;
  customer_email?: string;
}

/** Shared Stripe account: a payment another installation created is completed there, not here (as in the webhook). */
const OTHER_INSTALLATION_ERROR = 'Payment belongs to another installation';

/** The order owner recorded at checkout (`metadata.user_id`), ignoring empty placeholders. */
function readOrderUserId(metadata: Stripe.Metadata | null | undefined): string | null {
  const id = metadata?.user_id;
  return id && id !== 'null' ? id : null;
}

/**
 * A signed-in caller may complete an order only as its owner: the recorded `user_id` when set,
 * otherwise the buyer email, which both sides must have. An order with no address yet (an open session)
 * only tells its state. Anonymous callers fall through to the guest flow.
 */
function isCallerOrderOwner(user: User | null | undefined, ownerUserId: string | null, buyerEmail: string | null | undefined): boolean {
  if (!user) return true;
  if (ownerUserId) return ownerUserId === user.id;
  const buyer = buyerEmail?.toLowerCase();
  const caller = user.email?.toLowerCase();
  return !buyer || buyer === caller;
}

/**
 * Access granted to an account while nobody is signed in: the buyer is asked to sign in and gets the link,
 * also when the database only repeats that the order was already completed.
 */
function signInPrompt(user: User | null | undefined, result: PaymentRpcResult) {
  const signedOut = !user && !!result.access_granted;
  return { requires_login: signedOut || !!result.requires_login, send_magic_link: signedOut || !!result.send_magic_link };
}

/**
 * Helper function to update user profile with customer data from payment
 *
 * Only from the caller's own order (`metadata.user_id`), and only over a profile not changed since the
 * order was placed, so reopening an old receipt leaves newer edits.
 *
 * ALWAYS updates:
 * - Customer name: first_name, last_name, full_name
 *
 * ONLY if invoice requested (needs_invoice='true'):
 * - Company data: tax_id, company_name, address, city, zip_code, country
 *
 * Note: details of guest purchases wait for the confirmed owner of the address
 * (migrate_guest_payment_data_to_profile() stores a proposal they accept or reject).
 */
async function updateProfileWithCompanyData(
  serviceClient: AdminClient,
  userId: string,
  metadata: Stripe.Metadata,
  orderedAt: number
): Promise<void> {
  if (readOrderUserId(metadata) !== userId) return;
  try {
    const updateData: TablesUpdate<'profiles'> = {
      updated_at: new Date().toISOString()
    };

    // ALWAYS save customer name (from ANY payment, even without invoice)
    if (metadata.first_name) updateData.first_name = sanitizeMetadataField(metadata.first_name, 100);
    if (metadata.last_name) updateData.last_name = sanitizeMetadataField(metadata.last_name, 100);
    if (metadata.full_name) updateData.full_name = sanitizeMetadataField(metadata.full_name, 200);

    // Save company data ONLY if invoice was requested
    if (metadata.needs_invoice === 'true') {
      if (metadata.nip) updateData.tax_id = sanitizeMetadataField(metadata.nip, TAX_ID_MAX_LENGTH);
      if (metadata.company_name) updateData.company_name = sanitizeMetadataField(metadata.company_name, 200);
      if (metadata.address) updateData.address_line1 = sanitizeMetadataField(metadata.address, 300);
      if (metadata.city) updateData.city = sanitizeMetadataField(metadata.city, 100);
      if (metadata.postal_code) updateData.zip_code = sanitizeMetadataField(metadata.postal_code, 20);
      if (metadata.country) updateData.country = sanitizeMetadataField(metadata.country, 100);
    }

    // Only update if we have data to save
    if (Object.keys(updateData).length > 1) { // > 1 because updated_at is always present
      const changed = await serviceClient.from('profiles').update(updateData)
        .eq('id', userId).lt('updated_at', new Date(orderedAt * 1000).toISOString()).select('id');
      // No row to update: a missing profile is created, a newer one stays.
      const { error } = changed.error || changed.data.length ? changed
        : await serviceClient.from('profiles').upsert({ id: userId, ...updateData }, { onConflict: 'id', ignoreDuplicates: true });

      if (error) {
        console.error('Failed to update profile with customer data:', error);
      }
    }
  } catch (error) {
    console.error('Error updating profile with customer data:', error);
  }
}

/**
 * The webhook stored the order before the page opened, so the buyer data comes from the order. Who placed
 * it is read from Stripe: a guest order also gets the `user_id` of the account with its address.
 */
async function updateProfileFromStoredOrder(serviceClient: AdminClient, sessionId: string, userId: string): Promise<void> {
  try {
    const { data } = await serviceClient.from('payment_transactions').select('order_details').eq('session_id', sessionId).maybeSingle();
    const buyer = (data?.order_details as { buyer?: Record<string, unknown> } | null)?.buyer;
    if (!buyer) return;
    const session = await (await getStripeServer()).checkout.sessions.retrieve(sessionId);
    const text = Object.fromEntries(Object.entries(buyer).map(([key, value]) => [key, String(value ?? '')]));
    await updateProfileWithCompanyData(serviceClient, userId, { ...text, user_id: session.metadata?.user_id ?? '' }, session.created);
  } catch (error) {
    console.error('Error reading the stored order for the profile:', error);
  }
}

export interface OtoInfo {
  has_oto: boolean;
  // Upsell branch (legacy field names preserved; `upsell_code` is the
  // forward-symmetric alias and points at the same string as `coupon_code`).
  coupon_code?: string;
  coupon_id?: string;
  upsell_code?: string;
  upsell_coupon_id?: string;
  oto_product_id?: string;
  oto_product_slug?: string;
  oto_product_name?: string;
  oto_product_price?: number;
  oto_product_currency?: string;
  discount_type?: 'percentage' | 'fixed';
  discount_value?: number;
  expires_at?: string;
  duration_minutes?: number;
  // Downsell branch (populated only when oto_offers.downsell_product_id is set).
  // Pre-minted on the same RPC call as the upsell coupon so the OTO checkout
  // template can build the "Nie, dziękuję" URL without a second round-trip.
  downsell_code?: string;
  downsell_coupon_id?: string;
  downsell_product_id?: string;
  downsell_product_slug?: string;
  downsell_product_name?: string;
  downsell_product_price?: number;
  downsell_product_currency?: string;
  downsell_discount_type?: 'percentage' | 'fixed';
  downsell_discount_value?: number;
  downsell_expires_at?: string;
  downsell_duration_minutes?: number;
  // Fields for skipped OTO (e.g., user already owns the product)
  reason?: string;
  skipped_oto_product_id?: string;
  skipped_oto_product_slug?: string;
}

export interface PaymentIntentVerificationResult {
  purchaseRef?: string;
  declined?: true;
  payment_intent_id: string;
  payment_status?: string | null;
  status: string;
  customer_email?: string;
  amount?: number;
  currency?: string;
  metadata?: Record<string, unknown>;
  created?: number;
  access_granted?: boolean;
  requires_login?: boolean;
  is_guest_purchase?: boolean;
  scenario?: string;
  send_magic_link?: boolean;
  oto_info?: OtoInfo;
  error_code?: 'INVALID_SESSION' | 'ACCOUNT_MISMATCH';
  error?: string;
  reconciliation_error?: 'transient' | 'data';
}

/** The bank or the buyer ended the last attempt; the order still waits for another payment. */
function declinedPayment(intent: Stripe.Checkout.Session['payment_intent']): { declined?: true } {
  return intent && typeof intent === 'object' && intent.status === 'requires_payment_method' && intent.last_payment_error
    ? { declined: true } : {};
}

export interface PaymentVerificationResult {
  purchaseRef?: string;
  declined?: true;
  session_id: string;
  status: string;
  payment_status: string | null;
  customer_email?: string;
  amount_total?: number;
  currency?: string;
  metadata?: Record<string, unknown>;
  created?: number;
  expires_at?: number;
  access_granted?: boolean;
  already_had_access?: boolean;
  requires_login?: boolean;
  is_guest_purchase?: boolean;
  scenario?: string;
  access_expires_at?: string | null;
  send_magic_link?: boolean;
  oto_info?: OtoInfo;
  error_code?: 'INVALID_SESSION' | 'ACCOUNT_MISMATCH';
  error?: string;
  reconciliation_error?: 'transient' | 'data';
}

/**
 * Check if payment was already processed and return cached result from database.
 * This avoids unnecessary Stripe API calls for already-processed payments.
 * Returns null if payment not found in database (needs Stripe verification).
 */
export type PaymentStatusKind =
  | 'account_mismatch'
  | 'refunded'
  | 'disputed'
  | 'received'
  | 'data_error'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'expired'
  | 'magic_link_sent'
  | 'email_validation_failed';

interface VerifiedPaymentShape {
  payment_status?: string | null;
  status?: string;
  reconciliation_error?: 'transient' | 'data';
  access_granted?: boolean;
  scenario?: string;
  is_guest_purchase?: boolean;
  send_magic_link?: boolean;
  requires_login?: boolean;
  error?: string;
  error_code?: string;
}

interface MappedPaymentStatus {
  paymentStatus: PaymentStatusKind;
  accessGranted: boolean;
  errorMessage: string;
}

/**
 * Translates the success-shape of a verified payment result into the user-facing
 * status the payment-status page renders. Centralized here so both the Stripe
 * session and PaymentIntent branches share one source of truth and regressions
 * in the contract are caught by unit tests.
 */
export function mapVerifiedPaymentToStatus(result: VerifiedPaymentShape): MappedPaymentStatus {
  if (result.error_code === 'ACCOUNT_MISMATCH') return { paymentStatus: 'account_mismatch', accessGranted: false, errorMessage: '' };
  if (result.payment_status === 'disputed') return { paymentStatus: 'disputed', accessGranted: false, errorMessage: '' };
  if (result.payment_status === 'refunded') return { paymentStatus: 'refunded', accessGranted: false, errorMessage: '' };

  if (result.access_granted) {
    const requiresMagicLink = !!(result.requires_login && result.send_magic_link);
    return {
      paymentStatus: requiresMagicLink ? 'magic_link_sent' : 'completed',
      accessGranted: true,
      errorMessage: '',
    };
  }

  if (result.scenario === 'email_validation_failed_server_side') {
    return {
      paymentStatus: 'email_validation_failed',
      accessGranted: false,
      errorMessage: result.error || 'Invalid email address detected.',
    };
  }

  // Booked subscription invoices already have a user ID before the buyer confirms their address.
  if (result.send_magic_link && (result.is_guest_purchase || result.scenario === 'subscription_guest')) {
    return { paymentStatus: 'magic_link_sent', accessGranted: false, errorMessage: '' };
  }

  if (result.payment_status === 'paid' || result.status === 'succeeded') {
    return { paymentStatus: result.reconciliation_error === 'data' ? 'data_error' : 'received', accessGranted: false, errorMessage: result.error || '' };
  }

  return {
    paymentStatus: 'failed',
    accessGranted: false,
    errorMessage: result.error || 'Unknown error occurred',
  };
}

interface CachedPaymentAuthInput {
  visitor: { id: string; email: string | null } | null;
  transactionUserId: string | null;
  transactionEmail: string | null;
  hasAccess: boolean;
}

interface CachedPaymentAuthOutput {
  isStructuralGuestPurchase: boolean;
  isClaimedByCurrentUser: boolean;
  currentVisitorNeedsLogin: boolean;
}

export function classifyCachedPaymentAuth({
  visitor,
  transactionUserId,
  transactionEmail,
  hasAccess,
}: CachedPaymentAuthInput): CachedPaymentAuthOutput {
  const isClaimedByCurrentUser = !!visitor
    && hasAccess
    && !!transactionEmail
    && !!visitor.email
    && transactionEmail.toLowerCase() === visitor.email.toLowerCase();

  const isStructuralGuestPurchase = !transactionUserId;
  const currentVisitorNeedsLogin = !isClaimedByCurrentUser;

  return {
    isStructuralGuestPurchase,
    isClaimedByCurrentUser,
    currentVisitorNeedsLogin,
  };
}

function orderDeviceEntry(metadata: unknown): Record<string, string> {
  const binding = orderDeviceBinding(metadata as Record<string, unknown> | null);
  return binding ? { [ORDER_DEVICE_KEY]: binding } : {};
}

async function getProcessedPaymentFromDatabase(
  sessionId: string,
  serviceClient: AdminClient,
  user?: User | null,
  adjustedPaymentsOnly = false,
): Promise<PaymentVerificationResult | null> {
  // Look up existing completed transaction
  const { data: transaction, error } = await serviceClient
    .from('payment_transactions')
    .select(`
      id,
      session_id,
      product_id,
      customer_email,
      user_id,
      amount,
      currency,
      status,
      fulfillment_pending,
      created_at,
      metadata,
      subscription_id,
      products:product_id (
        id,
        slug,
        name,
        success_redirect_url
      )
    `)
    .eq('session_id', sessionId)
    .in('status', adjustedPaymentsOnly ? ['partially_refunded', 'refunded', 'disputed'] : ['completed', 'partially_refunded', 'refunded', 'disputed'])
    .maybeSingle();

  if (error || !transaction) {
    return null; // Not in database, need to verify with Stripe
  }

  if (!isCallerOrderOwner(user, transaction.user_id, transaction.customer_email)) {
    return {
      session_id: sessionId,
      status: 'complete',
      payment_status: 'paid',
      error_code: 'ACCOUNT_MISMATCH', access_granted: false, error: 'Session does not belong to current user'
    };
  }

  if (transaction.status === 'refunded' || transaction.status === 'disputed') {
    return {
      session_id: sessionId, status: 'complete', payment_status: transaction.status, metadata: { product_id: transaction.product_id },
      access_granted: false, requires_login: false, send_magic_link: false,
    };
  }

  if (transaction.fulfillment_pending === true) return null;
  if (!transaction.product_id) {
    return { session_id: sessionId, status: 'complete', payment_status: 'paid', error: 'Product is no longer available' };
  }

  // Check if user has access to the product
  const effectiveUserId = transaction.user_id || user?.id;
  const { data: accessRecord } = effectiveUserId
    ? await serviceClient
        .from('user_product_access')
        .select('id, access_expires_at')
        .eq('product_id', transaction.product_id)
        .eq('user_id', effectiveUserId)
        .maybeSingle()
    : { data: null };

  const hasAccess = !!accessRecord && (!accessRecord.access_expires_at
    || new Date(accessRecord.access_expires_at).getTime() > Date.now());
  const { isStructuralGuestPurchase, isClaimedByCurrentUser, currentVisitorNeedsLogin } =
    classifyCachedPaymentAuth({
      visitor: user ? { id: user.id, email: user.email || null } : null,
      transactionUserId: transaction.user_id,
      transactionEmail: transaction.customer_email,
      hasAccess,
    });

  const locale = await savedOrderLocale(serviceClient, transaction).catch(() => undefined);

  // Generate OTO info if applicable
  let otoInfo: OtoInfo = { has_oto: false };
  const renewed = !!(transaction.metadata as { sellf_renewal?: unknown } | null)?.sellf_renewal;
  if (!renewed && transaction.status === 'completed') try {
    const { data: otoResultRaw } = await serviceClient
      .rpc('generate_oto_coupon', {
        source_product_id_param: transaction.product_id,
        customer_email_param: transaction.customer_email,
        transaction_id_param: transaction.id
      });
    const otoResult = otoResultRaw as OtoInfo | null;

    if (otoResult?.has_oto || otoResult?.reason) {
      otoInfo = otoResult;
    }
  } catch (otoErr) {
    console.error('OTO generation exception (cached):', otoErr);
  }

  return {
    session_id: sessionId,
    status: 'complete',
    payment_status: 'paid',
    customer_email: transaction.customer_email,
    amount_total: transaction.amount, // Already in cents (DB stores cents, same as Stripe amount_total)
    currency: transaction.currency,
    metadata: {
      product_id: transaction.product_id,
      ...(transaction.user_id ? { user_id: transaction.user_id } : {}),
      // The buyer's checkout language: mail sent from this receipt uses it, whoever opens the page.
      ...(locale ? { locale } : {}),
      ...(renewed && { sellf_renewal: 'true' }),
      ...orderDeviceEntry(transaction.metadata),
    },
    created: Math.floor(new Date(transaction.created_at).getTime() / 1000),
    access_granted: hasAccess,
    already_had_access: false, // Can't determine from cache
    requires_login: currentVisitorNeedsLogin,
    is_guest_purchase: isStructuralGuestPurchase,
    scenario: isClaimedByCurrentUser
      ? 'logged_in_purchase_cached'
      : (isStructuralGuestPurchase ? 'guest_purchase_cached' : 'existing_user_guest_checkout_cached'),
    access_expires_at: accessRecord?.access_expires_at || null,
    send_magic_link: currentVisitorNeedsLogin,
    oto_info: otoInfo
  };
}

export async function verifyPaymentSession(
  sessionId: string,
  user?: User | null
): Promise<PaymentVerificationResult> {
  // SECURITY: This function must only run on the server
  if (typeof window !== 'undefined') {
    throw new Error('verifyPaymentSession can only be called on the server');
  }

  // Validate input
  if (!sessionId || typeof sessionId !== 'string') {
    return {
      session_id: sessionId || 'invalid',
      status: 'error',
      payment_status: null,
      error_code: 'INVALID_SESSION',
      error: 'Invalid session ID'
    };
  }

  // Default admin client for initial cache check (platform schema)
  const serviceClient = createAdminClient();

  try {
    // First, check if payment was already processed (database cache)
    // This avoids unnecessary Stripe API calls and enables E2E testing
    const cachedResult = await getProcessedPaymentFromDatabase(sessionId, serviceClient, user);
    if (cachedResult) {
      if (user && cachedResult.metadata?.user_id === user.id) await updateProfileFromStoredOrder(serviceClient, sessionId, user.id);
      return cachedResult;
    }

    // Payment not in database - verify with Stripe
    const stripe = await getStripeServer();

    // /api/verify-payment also accepts a PaymentIntent reference. Only a paid,
    // locally placed managed order can resolve that reference to a new receipt.
    if (sessionId.startsWith('pi_')) {
      const intent = await stripe.paymentIntents.retrieve(sessionId);
      if (intent.status === 'succeeded') {
        const checkout = await resolveIntentCheckout(stripe, serviceClient, intent);
        if (checkout.kind === 'managed' || checkout.kind === 'renewal') return verifyPaymentSession(checkout.session.id, user);
        if (checkout.kind === 'pending') return {
          session_id: sessionId, status: 'processing', payment_status: null, access_granted: false, reconciliation_error: 'transient',
        };
      }
      return { session_id: sessionId, status: 'invalid', payment_status: null, error_code: 'INVALID_SESSION', error: 'Invalid session ID' };
    }

    // Retrieve session from Stripe
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['line_items', 'payment_intent']
    });

    if (!session) {
      return {
        session_id: sessionId,
        status: 'not_found',
        payment_status: null,
        error: 'Session not found'
      };
    }

    if (await isForeignStripeMarker(readStripeInstanceMarker(session) ?? readStripeInstanceMarker(session.payment_intent))) {
      return { session_id: session.id, status: session.status || 'unknown', payment_status: session.payment_status,
        access_granted: false, error: OTHER_INSTALLATION_ERROR };
    }

    const checkout = session.mode === 'payment' && session.status === 'complete' && session.payment_status === 'paid'
      ? await checkoutOrder(serviceClient, session) : null;
    if (checkout === 'external') {
      return { session_id: session.id, status: 'not_found', payment_status: null, access_granted: false, error: 'Session not found' };
    }
    const buyer = managedBuyer(checkout, session);
    const ownsOrder = buyer
      ? isCallerOrderOwner(user, buyer.userId, buyer.email)
      : isCallerOrderOwner(user, readOrderUserId(session.metadata), session.customer_details?.email);
    if (!ownsOrder) {
      return {
        session_id: session.id,
        status: session.status || 'unknown',
        payment_status: session.payment_status,
        error_code: 'ACCOUNT_MISMATCH', access_granted: false, error: 'Session does not belong to current user'
      };
    }

    // Base response
    const baseResponse: PaymentVerificationResult = {
      session_id: session.id,
      status: session.status || 'unknown',
      payment_status: session.payment_status,
      customer_email: buyer?.email ?? (session.customer_details?.email || undefined),
      amount_total: session.amount_total || undefined,
      currency: session.currency || undefined,
      metadata: session.metadata || undefined,
      created: session.created,
      expires_at: session.expires_at,
      ...declinedPayment(session.payment_intent),
    };

    // Subscription mode: customer.subscription.* webhooks handle persistence + access.
    // One-time RPC below would reject trials (amount=0) and paid subs (amount mismatch).
    if (
      session.status === 'complete' &&
      session.payment_status === 'paid' &&
      session.mode === 'subscription'
    ) {
      const invoiceId = typeof session.invoice === 'string' ? session.invoice : session.invoice?.id;
      baseResponse.purchaseRef = invoiceId;
      if (invoiceId) {
        const receipt = await getProcessedPaymentFromDatabase(invoiceId, serviceClient, user);
        if (receipt) return { ...receipt, purchaseRef: invoiceId, session_id: session.id, scenario: user ? 'subscription' : 'subscription_guest' };
      }
      if (user) return { ...baseResponse, access_granted: false, scenario: 'subscription' };

      // The guest needs the confirmation link while the invoice is being fulfilled.
      return {
        ...baseResponse,
        access_granted: false,
        is_guest_purchase: true,
        send_magic_link: true,
        requires_login: true,
        scenario: 'subscription_guest',
      };
    }

    // If payment is complete, delegate to database function
    if (session.status === 'complete' && session.payment_status === 'paid') {
      const productId = buyer?.productId ?? session.metadata?.product_id;
      const customerEmail = buyer?.email ?? (session.customer_details?.email || session.customer_email);
      
      if (productId && customerEmail) {
        try {
          // Validate email for disposable domains
          const { ProductValidationService } = await import('@/lib/services/product-validation');
          const isValidEmail = await ProductValidationService.validateEmail(customerEmail);
          if (!isValidEmail) {
            return {
              ...baseResponse,
              access_granted: false,
              error: 'Invalid email address detected. Temporary email addresses are not allowed for purchases. Please contact support for assistance.',
              scenario: 'email_validation_failed_server_side'
            };
          }
          
          // Extract payment intent ID
          const stripePaymentIntentId = typeof session.payment_intent === 'object'
            ? session.payment_intent?.id
            : session.payment_intent;

          // Extract bump product IDs from metadata (multi-bump support)
          const bumpProductIdsStr = session.metadata?.bump_product_ids || '';
          const bumpProductId = session.metadata?.bump_product_id || null;
          const hasBump = session.metadata?.has_bump === 'true';
          
          // Parse bump IDs: prefer comma-separated bump_product_ids, fallback to single bump_product_id
          let bumpProductIds: string[] = bumpProductIdsStr
            ? bumpProductIdsStr.split(',').filter((id: string) => id.length > 0)
            : (hasBump && bumpProductId ? [bumpProductId] : []);

          // Detect metadata truncation and recover from Stripe line items
          const expectedBumpCount = parseInt(session.metadata?.bump_count || '0', 10);
          if (expectedBumpCount > 0 && bumpProductIds.length < expectedBumpCount) {
            console.warn('[verify-payment] BUMP_METADATA_TRUNCATED | session=%s | expected=%d | got=%d', session.id, expectedBumpCount, bumpProductIds.length);
            try {
              const lineItems = await stripe.checkout.sessions.listLineItems(session.id, {
                limit: 100,
                expand: ['data.price.product'],
              });
              const recoveredIds: string[] = [];
              for (const li of lineItems.data) {
                const product = li.price?.product;
                if (typeof product === 'object' && product && 'metadata' in product) {
                  const meta = (product as Stripe.Product).metadata;
                  if (meta?.is_bump === 'true' && meta?.product_id) {
                    recoveredIds.push(meta.product_id);
                  }
                }
              }
              if (recoveredIds.length >= expectedBumpCount) {
                bumpProductIds = recoveredIds;
              }
            } catch (lineItemErr) {
              console.error('[verify-payment] Failed to recover bump IDs from Stripe:', lineItemErr);
            }
          }
          
          // Extract coupon ID from metadata if present
          const couponId = buyer ? buyer.couponId : session.metadata?.coupon_id || null;
          const hasCoupon = buyer ? !!couponId : session.metadata?.has_coupon === 'true';

          // Use function that supports multiple order bumps (UUID array)
          const rpcParams = {
            session_id_param: session.id,
            product_id_param: productId,
            customer_email_param: customerEmail,
            amount_total: session.amount_total || 0,
            currency_param: session.currency || 'usd',
            stripe_payment_intent_id: stripePaymentIntentId || undefined,
            user_id_param: (buyer ? buyer.userId : user?.id) || undefined,
            bump_product_ids_param: bumpProductIds.length > 0 ? bumpProductIds : undefined,
            coupon_id_param: hasCoupon && couponId ? couponId : undefined,
            // Net subtotal: net-priced products validate the NET amount, not the gross.
            amount_subtotal_param: session.amount_subtotal ?? undefined,
            cart_version_param: readCartVersion(session.metadata),
            allow_inactive_product_param: readStripeInstanceMarker(session) !== null && await isOwnStripeMarker(readStripeInstanceMarker(session)!),
          };
          
          const { data: paymentResultRaw, error: paymentError } = await serviceClient
            .rpc('process_stripe_payment_completion_with_bump', rpcParams);

          const paymentResult = paymentResultRaw as PaymentRpcResult | null;

          if (paymentError) {
            console.error(
              '[verify-payment] PAYMENT_DB_FAILURE | session=%s | product=%s | email=%s | coupon_id=%s | amount=%d cents | error=%s (code=%s)',
              session.id, productId, redactEmail(customerEmail), couponId ?? 'none',
              session.amount_total, paymentError.message, paymentError.code
            );
            return {
              ...baseResponse,
              access_granted: false,
              reconciliation_error: paymentError.code?.startsWith('22') || ['P0001', '23505'].includes(paymentError.code) ? 'data' : 'transient',
              error: 'Failed to process payment'
            };
          }

          if (!paymentResult?.success) {
            logRejectedPayment({ source: 'verify-payment', reference: `session=${session.id}`, productId, email: customerEmail,
              couponId, amount: session.amount_total, result: paymentResult });
            return {
              ...baseResponse,
              access_granted: false,
              reconciliation_error: paymentResult?.error_kind === 'data' ? 'data' : 'transient',
              error: paymentResult?.error || 'Payment processing failed'
            };
          }

          await backfillBuyerDetails(serviceClient, {
            sessionId: session.id, metadata: session.metadata, customerDetails: session.customer_details,
          });

          await fulfillStripeOrder({
            supabase: serviceClient, stripe, transactionId: paymentResult.transaction_id,
            sessionId: session.id, paymentIntentId: stripePaymentIntentId, productId,
            customerEmail, amount: session.amount_total || 0,
            currency: session.currency || 'usd', metadata: session.metadata,
            checkoutSession: session, isGuest: paymentResult.is_guest_purchase,
            couponId: hasCoupon ? couponId : null,
          });

          if (user?.id && session.metadata) {
            await updateProfileWithCompanyData(
              serviceClient,
              user.id,
              session.metadata,
              session.created
            );
          }

          // Generate OTO coupon if configured for this product
          let otoInfo: OtoInfo = { has_oto: false };
          if (session.metadata?.sellf_renewal !== 'true' && (paymentResult.access_granted || paymentResult.is_guest_purchase)) {
            try {
              // Get transaction ID from payment_transactions table
              const { data: transaction } = await serviceClient
                .from('payment_transactions')
                .select('id')
                .eq('session_id', session.id)
                .single();

              if (transaction?.id) {
                const { data: otoResultRaw, error: otoError } = await serviceClient
                  .rpc('generate_oto_coupon', {
                    source_product_id_param: productId,
                    customer_email_param: customerEmail,
                    transaction_id_param: transaction.id
                  });
                const otoResult = otoResultRaw as OtoInfo | null;

                if (otoError) {
                  console.error('OTO generation error:', otoError);
                } else if (otoResult?.has_oto) {
                  otoInfo = otoResult;
                } else if (otoResult?.reason) {
                  // Pass through skipped OTO info (e.g., user already owns the product)
                  otoInfo = otoResult;
                }
              }
            } catch (otoErr) {
              console.error('OTO generation exception:', otoErr);
            }
          }

          return {
            ...baseResponse,
            access_granted: paymentResult?.access_granted || false,
            already_had_access: paymentResult?.already_had_access || false,
            ...signInPrompt(user, paymentResult),
            is_guest_purchase: paymentResult?.is_guest_purchase || false,
            scenario: paymentResult?.scenario,
            access_expires_at: paymentResult?.access_expires_at,
            // Use customer email from DB result, fallback to Stripe session, fallback to what we passed in
            customer_email: paymentResult?.customer_email || baseResponse.customer_email || customerEmail,
            oto_info: otoInfo
          };

        } catch (error) {
          console.error('Payment processing error:', error);
          return {
            ...baseResponse,
            access_granted: false,
            reconciliation_error: error instanceof Error && error.message.includes('Invalid custom field') ? 'data' : 'transient',
            error: 'Failed to process payment completion'
          };
        }
      }

      // Missing required data
      return {
        ...baseResponse,
        access_granted: false,
        reconciliation_error: 'data',
        error: !productId ? 'Product ID missing from session metadata' : 'Customer email missing from session'
      };
    }

    return baseResponse;

  } catch (error) {
    // Handle Stripe errors
    if (error && typeof error === 'object' && 'type' in error) {
      const stripeError = error as { type: string; message: string };
      if (stripeError.type === 'StripeInvalidRequestError') {
        return {
          session_id: sessionId,
          status: 'invalid',
          payment_status: null,
          error_code: 'INVALID_SESSION',
          error: 'Invalid session ID'
        };
      }
    }

    console.error('Payment verification error:', error);
    return {
      session_id: sessionId,
      status: 'error',
      payment_status: null,
      error: 'Payment verification failed'
    };
  }
}

/**
 * Verify Payment Intent and process payment
 * Used for custom payment form flow (not embedded checkout)
 */
export async function verifyPaymentIntent(
  paymentIntentId: string,
  user?: User | null
): Promise<PaymentIntentVerificationResult> {
  // SECURITY: This function must only run on the server
  if (typeof window !== 'undefined') {
    throw new Error('verifyPaymentIntent can only be called on the server');
  }

  // Validate input
  if (!paymentIntentId || typeof paymentIntentId !== 'string') {
    return {
      payment_intent_id: paymentIntentId || 'invalid',
      status: 'error',
      error: 'Invalid payment intent ID'
    };
  }

  try {
    // Get Stripe instance
    const stripe = await getStripeServer();

    // Retrieve payment intent from Stripe
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

    const serviceClient = createAdminClient();

    if (!paymentIntent) {
      return {
        payment_intent_id: paymentIntentId,
        status: 'not_found',
        error: 'Payment intent not found'
      };
    }

    if (paymentIntent.status === 'succeeded' && (paymentIntent.metadata?.sellf_renewal === 'true' || paymentIntent.managed_payments?.enabled || !paymentIntent.metadata?.product_id ||
        !(paymentIntent.receipt_email || paymentIntent.metadata?.email))) {
      const checkout = await resolveIntentCheckout(stripe, serviceClient, paymentIntent);
      const intent = { payment_intent_id: paymentIntent.id, status: paymentIntent.status, amount: paymentIntent.amount };
      if (checkout.kind === 'foreign') return { ...intent, access_granted: false, error: OTHER_INSTALLATION_ERROR };
      if (checkout.kind === 'pending') return { ...intent, access_granted: false, reconciliation_error: 'transient', error: 'Awaiting paid checkout session' };
      if (checkout.kind === 'managed' || checkout.kind === 'renewal') {
        // Payment references distinguish receipts by the presence of session_id.
        const { session_id: sessionId, amount_total: total, ...verified } = await verifyPaymentSession(checkout.session.id, user);
        if (sessionId !== checkout.session.id) throw new Error('Checkout session mismatch');
        return { ...verified, ...intent, purchaseRef: verified.purchaseRef ?? sessionId, amount: total ?? intent.amount };
      }
    }

    if (!isCallerOrderOwner(user, readOrderUserId(paymentIntent.metadata), paymentIntent.metadata?.email || paymentIntent.receipt_email)) {
      return { payment_intent_id: paymentIntent.id, status: paymentIntent.status, access_granted: false, error_code: 'ACCOUNT_MISMATCH', error: 'Session does not belong to current user' };
    }

    // Base response
    const baseResponse: PaymentIntentVerificationResult = {
      payment_intent_id: paymentIntent.id,
      status: paymentIntent.status,
      // The order's address first, as fulfillment uses it: the receipt address may differ.
      customer_email: paymentIntent.metadata?.email || paymentIntent.receipt_email || undefined,
      amount: paymentIntent.amount,
      currency: paymentIntent.currency,
      metadata: paymentIntent.metadata || undefined,
      created: paymentIntent.created,
      ...declinedPayment(paymentIntent),
    };

    // If payment is successful, process it
    if (paymentIntent.status === 'succeeded') {
      const productId = paymentIntent.metadata?.product_id;
      const customerEmail = paymentIntent.metadata?.email || paymentIntent.receipt_email;

      if (productId && customerEmail) {
        try {
          // Validate email for disposable domains
          const { ProductValidationService } = await import('@/lib/services/product-validation');
          const isValidEmail = await ProductValidationService.validateEmail(customerEmail);
          if (!isValidEmail) {
            return {
              ...baseResponse,
              access_granted: false,
              error: 'Invalid email address detected. Temporary email addresses are not allowed for purchases. Please contact support for assistance.',
              scenario: 'email_validation_failed_server_side'
            };
          }

          // Extract metadata (multi-bump support)
          const bumpProductIdsStr = paymentIntent.metadata?.bump_product_ids || '';
          const bumpProductIdLegacy = paymentIntent.metadata?.bump_product_id || null;
          const couponId = paymentIntent.metadata?.coupon_id || null;

          // Parse bump IDs: prefer comma-separated bump_product_ids, fallback to single
          let bumpProductIds: string[] = bumpProductIdsStr
            ? bumpProductIdsStr.split(',').filter((id: string) => id.length > 0)
            : (bumpProductIdLegacy ? [bumpProductIdLegacy] : []);

          // Detect metadata truncation and recover from pending transaction
          const expectedBumpCount = parseInt(paymentIntent.metadata?.bump_count || '0', 10);
          if (expectedBumpCount > 0 && bumpProductIds.length < expectedBumpCount) {
            console.warn('[verify-payment] BUMP_METADATA_TRUNCATED | pi=%s | expected=%d | got=%d', paymentIntent.id, expectedBumpCount, bumpProductIds.length);
            const { data: pendingTx } = await serviceClient
              .from('payment_transactions')
              .select('metadata')
              .eq('stripe_payment_intent_id', paymentIntent.id)
              .maybeSingle();
            const fullBumpIds = (pendingTx?.metadata as Record<string, unknown>)?.bump_product_ids_full;
            if (Array.isArray(fullBumpIds) && fullBumpIds.length >= expectedBumpCount) {
              bumpProductIds = fullBumpIds as string[];
              console.info('[verify-payment] Recovered %d bump IDs from pending transaction', fullBumpIds.length);
            }
          }

          // Net subtotal: net-priced products validate the NET amount, not the gross. Resolve
          // the owning Checkout Session for amount_subtotal; fail-safe → null falls back to gross.
          const ownerSessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntent.id, limit: 1 });
          const ownerSession = ownerSessions.data[0];
          const canonicalSessionId = ownerSession?.id || paymentIntent.id;
          const piAmountSubtotal = ownerSession?.amount_subtotal ?? undefined;

          if (await isForeignStripeMarker(readStripeInstanceMarker(paymentIntent) ?? readStripeInstanceMarker(ownerSession))) {
            return { ...baseResponse, access_granted: false, error: OTHER_INSTALLATION_ERROR };
          }

          const ownerUserId = readOrderUserId(paymentIntent.metadata) ?? readOrderUserId(ownerSession?.metadata);
          if (!isCallerOrderOwner(user, ownerUserId, customerEmail || ownerSession?.customer_details?.email)) {
            return { payment_intent_id: paymentIntent.id, status: paymentIntent.status, access_granted: false, error_code: 'ACCOUNT_MISMATCH', error: 'Session does not belong to current user' };
          }

          // A subscription payment is booked from its invoice only (as in the webhook).
          if (paymentIntent.metadata?.product_type === 'subscription' || ownerSession?.mode === 'subscription') {
            const { data: booked } = await serviceClient.from('payment_transactions')
              .select('session_id').eq('stripe_payment_intent_id', paymentIntent.id).maybeSingle();
            baseResponse.purchaseRef = booked?.session_id ?? (typeof ownerSession?.invoice === 'string'
              ? ownerSession.invoice : ownerSession?.invoice?.id);
            const receipt = booked?.session_id
              ? await getProcessedPaymentFromDatabase(booked.session_id, serviceClient, user) : null;
            if (receipt) return { ...receipt, purchaseRef: booked?.session_id ?? undefined, payment_intent_id: paymentIntent.id, status: paymentIntent.status,
              scenario: user ? 'subscription' : 'subscription_guest' };
            return { ...baseResponse, access_granted: false,
              ...(user ? { scenario: 'subscription' } : { is_guest_purchase: true, send_magic_link: true, requires_login: true, scenario: 'subscription_guest' }) };
          }

          baseResponse.purchaseRef = canonicalSessionId;
          const settled = await getProcessedPaymentFromDatabase(canonicalSessionId, serviceClient, user, true);
          if (settled) return { ...settled, payment_intent_id: paymentIntent.id, status: paymentIntent.status };

          // Process payment using database function (multi-bump UUID array)
          const rpcParams = {
            session_id_param: canonicalSessionId,
            product_id_param: productId,
            customer_email_param: customerEmail,
            amount_total: paymentIntent.amount,
            currency_param: paymentIntent.currency,
            stripe_payment_intent_id: paymentIntent.id,
            user_id_param: user?.id || undefined,
            bump_product_ids_param: bumpProductIds.length > 0 ? bumpProductIds : undefined,
            coupon_id_param: couponId || undefined,
            amount_subtotal_param: piAmountSubtotal,
            cart_version_param: readCartVersion(ownerSession?.metadata ?? paymentIntent.metadata),
            allow_inactive_product_param: (readStripeInstanceMarker(paymentIntent) ?? readStripeInstanceMarker(ownerSession)) !== null
              && await isOwnStripeMarker((readStripeInstanceMarker(paymentIntent) ?? readStripeInstanceMarker(ownerSession))!),
          };

          const { data: paymentResultRaw2, error: paymentError } = await serviceClient
            .rpc('process_stripe_payment_completion_with_bump', rpcParams);

          const paymentResult = paymentResultRaw2 as PaymentRpcResult | null;

          if (paymentError) {
            console.error(
              '[verify-payment] PAYMENT_DB_FAILURE | pi=%s | product=%s | email=%s | coupon_id=%s | amount=%d cents | error=%s (code=%s)',
              paymentIntent.id, productId, redactEmail(customerEmail), couponId ?? 'none',
              paymentIntent.amount, paymentError.message, paymentError.code
            );
            return {
              ...baseResponse,
              access_granted: false,
              reconciliation_error: paymentError.code?.startsWith('22') || ['P0001', '23505'].includes(paymentError.code) ? 'data' : 'transient',
              error: 'Failed to process payment'
            };
          }

          if (!paymentResult?.success) {
            logRejectedPayment({ source: 'verify-payment', reference: `pi=${paymentIntent.id}`, productId, email: customerEmail,
              couponId, amount: paymentIntent.amount, result: paymentResult });
            return {
              ...baseResponse,
              access_granted: false,
              reconciliation_error: paymentResult?.error_kind === 'data' ? 'data' : 'transient',
              error: paymentResult?.error || 'Payment processing failed'
            };
          }

          await backfillBuyerDetails(serviceClient, {
            sessionId: canonicalSessionId, metadata: ownerSession?.metadata ?? paymentIntent.metadata,
            customerDetails: ownerSession?.customer_details,
          });
          await fulfillStripeOrder({
            supabase: serviceClient, stripe, transactionId: paymentResult.transaction_id,
            sessionId: canonicalSessionId, paymentIntentId: paymentIntent.id, productId,
            customerEmail, amount: paymentIntent.amount,
            currency: paymentIntent.currency, metadata: ownerSession?.metadata ?? paymentIntent.metadata,
            checkoutSession: ownerSession, isGuest: paymentResult.is_guest_purchase, couponId,
          });

          // Update user profile with company data if invoice was requested
          if (user?.id && paymentIntent.metadata) {
            await updateProfileWithCompanyData(
              serviceClient,
              user.id,
              paymentIntent.metadata,
              paymentIntent.created
            );
          }

          // Generate OTO coupon if configured for this product
          let otoInfo: OtoInfo = { has_oto: false };
          if (paymentResult.access_granted || paymentResult.is_guest_purchase) {
            try {
              // Get transaction ID from payment_transactions table
              const { data: transaction } = await serviceClient
                .from('payment_transactions')
                .select('id')
                .eq('session_id', canonicalSessionId)
                .single();

              if (transaction?.id) {
                const { data: otoResultRaw, error: otoError } = await serviceClient
                  .rpc('generate_oto_coupon', {
                    source_product_id_param: productId,
                    customer_email_param: customerEmail,
                    transaction_id_param: transaction.id
                  });
                const otoResult = otoResultRaw as OtoInfo | null;

                if (otoError) {
                  console.error('OTO generation error:', otoError);
                } else if (otoResult?.has_oto) {
                  otoInfo = otoResult;
                } else if (otoResult?.reason) {
                  // Pass through skipped OTO info (e.g., user already owns the product)
                  otoInfo = otoResult;
                }
              }
            } catch (otoErr) {
              console.error('OTO generation exception:', otoErr);
            }
          }

          // Convert database response to our interface
          return {
            ...baseResponse,
            access_granted: paymentResult?.access_granted || false,
            ...signInPrompt(user, paymentResult),
            is_guest_purchase: paymentResult?.is_guest_purchase || false,
            scenario: paymentResult?.scenario,
            // Use customer email from DB result, fallback to Stripe, fallback to what we passed in
            customer_email: paymentResult?.customer_email || baseResponse.customer_email || customerEmail,
            oto_info: otoInfo
          };

        } catch (error) {
          console.error('Payment processing error:', error);
          return {
            ...baseResponse,
            access_granted: false,
            reconciliation_error: error instanceof Error && error.message.includes('Invalid custom field') ? 'data' : 'transient',
            error: 'Failed to process payment completion'
          };
        }
      }

      // Missing required data
      return {
        ...baseResponse,
        access_granted: false,
        reconciliation_error: 'data',
        error: !productId ? 'Product ID missing from payment intent metadata' : 'Customer email missing from payment intent'
      };
    }

    return baseResponse;

  } catch (error) {
    // Handle Stripe errors
    if (error && typeof error === 'object' && 'type' in error) {
      const stripeError = error as { type: string; message: string };
      if (stripeError.type === 'StripeInvalidRequestError') {
        return {
          payment_intent_id: paymentIntentId,
          status: 'invalid',
          error: 'Invalid payment intent ID'
        };
      }
    }

    console.error('Payment intent verification error:', error);
    return {
      payment_intent_id: paymentIntentId,
      status: 'error',
      error: 'Payment intent verification failed'
    };
  }
}
