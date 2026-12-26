// types/payment.ts
// Type definitions for payment-related operations

import type { PaymentSalesFields } from '@/lib/payments/sales-fields';
import type { Json } from './database';
import type { TaxComponent } from '@/lib/services/tax-snapshot';
import type { IssueRefundError } from '@/lib/refunds/issue';

export interface PaymentSession {
  id: string;
  session_id: string | null;
  provider_type: 'stripe';
  product_id: string | null;
  user_id?: string;
  customer_email: string;
  amount: number;
  currency: string;
  status: PaymentTransaction['status'] | 'failed' | 'cancelled';
  metadata: Record<string, unknown>;
  expires_at: string | null;
  completed_at?: string;
  created_at: string;
  updated_at: string;
}

export interface InvoiceInfo {
  status: 'issuing' | 'issued' | 'failed' | 'corrected'; number: string | null; view_url: string | null; error: string | null; attempts: number;
}

export interface PaymentTransaction extends Partial<PaymentSalesFields> {
  is_test_payment?: boolean;
  delivery_consent?: import('@/lib/orders/delivery-consent-server').DeliveryConsentRecord | null;
  order_number?: number | null;
  coupon_code?: string | null;
  payment_provider?: string;
  /** Subscription invoice orders: the Stripe subscription row this payment belongs to. */
  subscription_id?: string | null;
  payment_due_at?: string | null;
  transfer_details?: Json | null;
  transfer_mail_sent_at?: string | null;
  reminder_mail_sent_at?: string | null;
  cancelled_mail_sent_at?: string | null;
  transfer_paid_mail_sent_at?: string | null;
  transfer_mail_delivery_unknown?: boolean;
  reminder_mail_delivery_unknown?: boolean;
  cancelled_mail_delivery_unknown?: boolean;
  transfer_paid_mail_delivery_unknown?: boolean;

  /** Unpaid transfer lifecycle (null outside a timed reservation). */
  reminder_at?: string | null;
  release_at?: string | null;
  invoice_hold_at?: string | null;
  transfer_declared_at?: string | null;
  transfer_declared_note?: string | null;
  cancel_reason?: 'admin' | 'payment_window_expired' | string | null;
  /** The reason the administrator gave when cancelling. */
  cancel_note?: string | null;
  reopened_at?: string | null;
  invoice?: InvoiceInfo | null;
  /** Payment number at the payment operator (e.g. Tpay), when known. */
  provider_payment_ref?: string | null;
  /** Imported order: the previous shop, its payment gateway and the order's number there. @see lib/imports/origin.ts */
  source_system?: string | null;
  source_ref?: string | null;
  source_gateway?: string | null;
  id: string;
  session_id: string;
  user_id: string | null;
  customer_email?: string | null;
  product_id: string;
  amount: number;
  currency: string;
  stripe_payment_intent_id?: string;
  status: 'completed' | 'refunded' | 'disputed' | 'pending' | 'partially_refunded' | 'abandoned' | 'awaiting_payment' | 'cancelled';
  refunded_amount: number;
  refunded_at?: string;
  refunded_by?: string;
  refund_reason?: string;
  /** Latest Stripe refund as the payments API returns it; status failed/canceled = the money stayed with the seller. */
  refund?: { id: string; status?: string | null; amount?: number | null } | null;
  metadata: Record<string, unknown>;
  /** Versioned checkout module values saved on the transaction. */
  order_details?: Json | null;
  /** Buyer answers to product-level custom_checkout_fields. JSONB `{id: value}`. */
  custom_field_values?: Record<string, unknown> | null;
  product?: {
    id: string;
    name: string | null;
    slug: string | null;
    /** Definitions for resolving custom_field_values into label + type. */
    custom_checkout_fields?: import('@/lib/validations/custom-checkout-fields').CustomFieldDefinition[] | null;
  };
  line_items?: PaymentTransactionLineItem[];
  created_at: string;
  updated_at: string;
}

export interface PaymentTransactionLineItem {
  id: string;
  transaction_id: string;
  product_id: string | null;
  item_type: 'main_product' | 'order_bump';
  product_name: string | null;
  quantity: number;
  unit_price: number;
  total_price: number;
  discounted_total?: number | null;
  currency: string;
  metadata?: Json | null;
  // VAT/tax snapshot, frozen at purchase. Amounts in MINOR units (unlike
  // unit_price/total_price which are major units). Null on legacy/uncaptured rows.
  net_amount?: number | null;
  tax_amount?: number | null;
  vat_rate?: number | null;
  tax_behavior?: 'inclusive' | 'exclusive' | null;
  vat_exempt?: boolean;
  taxability_reason?: string | null;
  tax_breakdown?: TaxComponent[];
}

export interface CreateCheckoutSessionRequest {
  productId: string;
  email?: string; // Required for guest checkout, optional for authenticated users
  successUrl?: string;
  cancelUrl?: string;
}

export interface CreateCheckoutSessionResponse {
  sessionId: string;
  checkoutUrl: string;
}

export interface WebhookEvent {
  id: string;
  event_id: string;
  provider_type: 'stripe';
  event_type: string;
  event_data: Record<string, unknown>;
  processed_at: string;
  created_at: string;
}

export interface RefundRequest {
  transactionId: string;
  amount?: number; // Partial refund amount, if not provided - full refund
  reason?: string;
  /** The seller's own words, stored as the order's refund reason instead of the reason code. */
  note?: string;
  /** One per refund dialog: a repeated submit returns the first refund. */
  idempotencyKey?: string;
  /** Bank transfer orders: the seller sent the money back from the bank. */
  bankTransferSent?: boolean;
}

export interface RefundResponse {
  success: boolean;
  refundId?: string;
  amount?: number;
  message: string;
  /** Why the refund was refused; the panel shows it in its language. */
  errorCode?: IssueRefundError;
  /** rate_limited: whole minutes until the next refund is allowed. */
  retryAfterMinutes?: number;
}

export interface GuestPurchase {
  id: string;
  customer_email: string;
  product_id: string;
  transaction_id: string;
  claimed_by_user_id?: string;
  access_expires_at?: string;
  claimed_at?: string;
  created_at: string;
  products?: {
    name: string;
    slug: string;
  };
}

export interface PaymentHistory {
  transaction_id: string;
  product_name: string;
  product_slug: string;
  amount: number;
  currency: string;
  payment_date: string;
  status: 'completed' | 'partially_refunded' | 'refunded' | 'disputed';
  refunded_amount: number;
}
