import type { ValidatedProduct } from '@/lib/services/product-validation';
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
export type ProductForCheckout = ValidatedProduct;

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
