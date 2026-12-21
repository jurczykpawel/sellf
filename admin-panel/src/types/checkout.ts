import type { CheckoutOrderBump } from '@/lib/orders/checkout-order';
// Error types for better error handling
export enum CheckoutErrorType {
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  RATE_LIMIT_ERROR = 'RATE_LIMIT_ERROR',
  PRODUCT_NOT_FOUND = 'PRODUCT_NOT_FOUND',
  PRODUCT_UNAVAILABLE = 'PRODUCT_UNAVAILABLE',
  DUPLICATE_ACCESS = 'DUPLICATE_ACCESS',
  STRIPE_ERROR = 'STRIPE_ERROR',
  UNKNOWN_ERROR = 'UNKNOWN_ERROR'
}

export class CheckoutError extends Error {
  constructor(
    public type: CheckoutErrorType,
    message: string,
    public statusCode: number = 500,
    /** Machine-readable code a client translates (e.g. AMOUNT_BELOW_MINIMUM). */
    public code?: string
  ) {
    super(message);
    this.name = 'CheckoutError';
  }
}

// Request/Response types
export interface CreateCheckoutRequest {
  productId: string;
  email?: string;
  /** @deprecated Use bumpProductIds instead */
  bumpProductId?: string;
  bumpProductIds?: string[]; // Multiple order bump product IDs
  couponCode?: string; // NEW: Optional discount code
  successUrl?: string; // NEW: Optional OTO redirect URL
  customAmount?: number; // Pay What You Want - customer-chosen price
}

export interface CreateCheckoutResponse {
  clientSecret: string;
  sessionId: string;
}

export interface CheckoutErrorResponse {
  error: string;
  type: CheckoutErrorType;
}

// Product types for checkout
export interface ProductForCheckout {
  checkout_profile?: unknown;
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price: number;
  currency: string;
  is_active: boolean;
  available_from: string | null;
  available_until: string | null;
  // Pay What You Want fields
  allow_custom_price?: boolean;
  custom_price_min?: number;
  // Sale price (Omnibus) — when active, this is the price actually charged
  sale_price?: number | null;
  sale_price_until?: string | null;
  sale_quantity_limit?: number | null;
  sale_quantity_sold?: number | null;
  // VAT/Tax fields
  vat_rate: number | null;
  price_includes_vat: boolean;
  vat_exempt: boolean;
  vat_exempt_note: string | null;
  // Subscription fields (Phase 2 — Subscriptions MVP)
  product_type: 'one_time' | 'subscription';
  billing_interval: 'day' | 'week' | 'month' | 'year' | null;
  billing_interval_count: number | null;
  recurring_price: number | null;
  trial_days: number | null;
  // durable Stripe Price binding
  stripe_price_id: string | null;
}

// User access types
export interface UserAccessData {
  access_expires_at: string | null;
  access_duration_days: number | null;
  access_granted_at: string;
}

// Checkout session options
export interface CheckoutSessionOptions {
  product: ProductForCheckout;
  /** Order bumps offered with the product, priced from order_bumps (@see lib/orders/checkout-order.ts). */
  bumps?: CheckoutOrderBump[];
  email?: string;
  userId?: string;
  returnUrl: string;
  embedSessionId?: string;
  /** Purchase attribution reference pinned in Stripe metadata (@see lib/attribution/store.ts). */
  attributionRef?: string;
  locale?: 'pl' | 'en' | 'auto';
  coupon?: {
    id: string;
    code: string;
    discount_type: 'percentage' | 'fixed' | 'set_price';
    discount_value: number;
    exclude_order_bumps?: boolean;
    allowed_product_ids?: string[];
  };
  customAmount?: number; // Pay What You Want - customer-chosen price
}
