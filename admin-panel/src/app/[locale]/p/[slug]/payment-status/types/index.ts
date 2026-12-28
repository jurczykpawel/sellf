import type { PaidPurchase } from '@/lib/payment/paid-purchase';

export type PaymentStatus = 
  | 'account_mismatch'
  | 'refunded'
  | 'disputed'
  | 'received'
  | 'data_error'
  | 'processing' 
  | 'completed' 
  | 'failed' 
  | 'expired' 
  | 'guest_purchase' 
  | 'magic_link_sent'
  | 'email_validation_failed';

export interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  canonical_name?: string;
  icon: string;
  price: number;
  currency: string;
}

export interface StatusInfo {
  emoji: string;
  title: string;
  color: string;
  bgColor: string;
}

export interface PaymentStatusViewProps {
  product: Product;
  accessGranted: boolean;
  errorMessage: string;
  paymentStatus: PaymentStatus;
  /** Masked for a visitor who is not signed in (E3-B10); then `customerEmailMasked` is true. */
  customerEmail?: string;
  customerEmailMasked?: boolean;
  /** The order was sold through Managed Payments. */
  managedSale?: boolean;
  sessionId?: string;
  paymentIntentId?: string;
  redirectUrl?: string;
  /** Set when the order was charged in another currency than the product's. */
  purchase?: PaidPurchase;
  /** False when this purchase's sign-in link was already delivered: no automatic send on this visit. */
  autoSendMagicLink?: boolean;
  /** The check was skipped for now: ask again every 3 seconds. */
  autoRefresh?: boolean;
}

export interface MagicLinkState {
  sent: boolean;
  sending: boolean;
  showSpinnerForMinTime: boolean;
}

export interface CaptchaState {
  token: string | null;
  error: string | null;
  timeout: boolean;
  showInteractiveWarning: boolean;
}

export interface ValidationState {
  termsAccepted: boolean;
  needsTurnstile: boolean;
  showValidationBlock: boolean;
}

export interface WindowDimensions {
  width: number;
  height: number;
}

export interface StatusInfo {
  emoji: string;
  title: string;
  color: string;
  bgColor: string;
}
