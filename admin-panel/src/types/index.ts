import type { ProductMarketingFields } from '@/lib/validations/product-marketing';
import type { ContentDeliveryType } from '@/lib/validations/product';
import type { RefundMethod } from '@/lib/refunds/payment-status';

export interface Product {
  sales_mode?: 'direct' | 'managed';
  /** Set when `name` shows a translation: the base name, for records and analytics. */
  canonical_name?: string;
  imageAlt?: string;
  stripe_tax_code?: string | null;
  event_mode?: boolean;
  allow_repeat_purchase?: boolean;
  sessions?: import('@/lib/events/schema').EventSessionInput[];
  id: string
  name: string
  slug: string
  description: string
  long_description?: string | null
  icon: string
  // Product images and video for enhanced checkout
  image_url?: string | null
  thumbnail_url?: string | null
  preview_video_url?: string | null
  /**
   * Playback options for preview_video_url shown on checkout / product page.
   * Empty object means "use Playerstack defaults" (click-to-load thumbnail).
   * Validated by validatePreviewVideoConfig in lib/validations/product.ts.
   */
  preview_video_config?: {
    autoplay?: boolean
    loop?: boolean
    muted?: boolean
    controls?: boolean
    saved_position?: boolean
  } | null
  price: number
  currency: string
  // VAT/Tax configuration
  vat_rate?: number | null
  price_includes_vat: boolean
  vat_exempt: boolean
  vat_exempt_note?: string | null
  // Structured features for product presentation
  features?: ProductFeature[] | null
  marketing_fields?: ProductMarketingFields
  layout_template: string
  is_active: boolean
  is_featured: boolean
  is_listed: boolean
  /** Set when the product is in the archive (hidden from the store and product lists). */
  archived_at?: string | null
  // Bundle: when true this product groups other products as components
  is_bundle: boolean
  // Component count for a bundle (populated by the list API only)
  bundle_item_count?: number
  // EU Omnibus Directive (2019/2161)
  omnibus_exempt: boolean
  // Sale price (promotional pricing)
  sale_price?: number | null
  sale_price_until?: string | null
  // Sale quantity limits (quantity-based promotional limits)
  sale_quantity_limit?: number | null
  sale_quantity_sold?: number
  // Temporal availability fields
  available_from?: string | null
  available_until?: string | null
  // Auto-grant access duration for users
  auto_grant_duration_days?: number | null
  renewal_enabled?: boolean
  renewal_price?: number | null
  renewal_duration_days?: number | null
  renewal_after_sale?: boolean
  // Content delivery fields (clean implementation)
  content_delivery_type: ContentDeliveryType
  content_config: ProductContentConfig
  // Funnel / OTO settings
  success_redirect_url?: string | null
  pass_params_to_redirect: boolean
  // Refund settings
  is_refundable: boolean
  refund_period_days?: number | null
  // Waitlist settings (for inactive products)
  enable_waitlist: boolean
  // Pay What You Want / Custom Pricing
  allow_custom_price: boolean
  custom_price_min: number
  show_price_presets: boolean
  custom_price_presets: number[]
  // Checkout template + custom fields (Phase 3 — checkout templates feat)
  checkout_profile?: import('@/lib/checkout-modules/profile').CheckoutProfile | null
  checkout_template: string
  custom_checkout_fields: import('@/lib/validations/custom-checkout-fields').CustomFieldDefinition[]
  // Embed checkout (per-product toggle; complements env-level origin allowlist)
  delivery_consent_required?: boolean
  delivery_consent_text_pl?: string | null
  delivery_consent_text_en?: string | null
  lead_consent_required?: boolean
  lead_consent_version?: string
  lead_consent_text_pl?: string
  lead_consent_text_en?: string
  embed_enabled?: boolean
  // License keys (signed JWT issued on purchase)
  issue_license_on_purchase?: boolean
  license_tier?: string | null
  license_duration_days?: number | null
  // Subscription (Phase 4 — Subscriptions MVP)
  product_type?: 'one_time' | 'subscription'
  billing_interval?: 'day' | 'week' | 'month' | 'year' | null
  billing_interval_count?: number | null
  recurring_price?: number | null
  trial_days?: number | null
  payment_grace_days?: number
  // M:N variant relationship (populated by API when needed)
  variant_groups?: ProductVariantGroup[]
  created_at: string
  updated_at: string
  tenant_id?: string
}

export interface ProductFeature {
  title: string
  items: string[]
}

export interface ProductContentConfig {
  // For redirect type
  redirect_url?: string
  // For content type
  content_items?: ContentItem[]
  /** Course layout over `content_items`; absent or empty for a plain list. */
  sections?: CourseSection[]
  /** Set only in what a buyer receives: the stored layout cannot be read, no material is sent. */
  course_error?: true
}

export interface CourseSection {
  id: string
  lang: 'pl' | 'en'
  title: string
  lessons: CourseLesson[]
}

export interface CourseLesson {
  id: string
  title: string
  item_ids: string[]
}

export interface ContentItem {
  id: string
  type: 'video_embed' | 'download_link' | 'external_link' | 'markdown_text' | 'hosted_video' | 'hosted_file' // Extensible for future
  title: string
  description?: string
  config: ContentItemConfig
  order: number
  is_active: boolean
}

export interface ContentItemConfig {
  // For video_embed
  embed_url?: string
  // Video embed options
  autoplay?: boolean
  loop?: boolean
  muted?: boolean
  controls?: boolean
  saved_position?: boolean
  // For download_link
  download_url?: string
  file_name?: string
  file_size?: string
  // For external_link
  url?: string
  button_label?: string
  // For markdown_text
  markdown?: string
  // For future hosted content
  hosted_file_id?: string
  mime_type?: string
  // Common settings
  thumbnail_url?: string
  duration?: string
  access_level?: 'basic' | 'premium' | 'vip'
}

export interface UserProductAccess {
  id: string
  user_id: string
  product_id: string
  access_granted_at: string
  access_expires_at?: string | null
  access_duration_days?: number | null
  created_at: string
  tenant_id?: string
  
  // Include these fields from the view for convenience
  product_slug?: string
  product_name?: string
  product_price?: number
  product_currency?: string
}

export interface AdminUser {
  id: string
  email: string
  created_at: string
}

export interface AuditLog {
  id: string
  action: string
  user_id: string
  details: Record<string, unknown>
  created_at: string
}

export interface GatekeeperConfig {
  supabaseUrl: string
  supabaseAnonKey: string
  productSlug?: string
  enableMultitenant?: boolean
}

export interface User {
  id: string
  email: string
  created_at: string
  email_confirmed_at?: string
  last_sign_in_at?: string
  raw_app_meta_data?: Record<string, unknown>
  raw_user_meta_data?: Record<string, unknown>
}

export interface UserWithAccess extends User {
  product_access: {
    product_slug: string
    product_name: string
    product_price?: number
    product_currency?: string
    product_icon?: string
    product_is_active?: boolean
    granted_at: string
  }[]
  
  // Statistics
  stats?: {
    total_products: number
    total_value: number
    last_access_granted_at: string | null
    first_access_granted_at: string | null
  }
}

export interface WebhookConfig {
  id: string
  name: string
  endpoint_url: string
  is_enabled: boolean
  is_global: boolean
  product_id?: string | null
  secret_key?: string | null
  headers: Record<string, string>
  retry_attempts: number
  timeout_seconds: number
  tenant_id?: string
  created_at: string
  updated_at: string
}

export interface WebhookLog {
  id: string
  webhook_config_id: string
  user_id?: string | null
  product_id?: string | null
  endpoint_url: string
  request_payload: Record<string, unknown>
  request_headers: Record<string, string>
  response_status?: number | null
  response_body?: string | null
  response_headers: Record<string, string>
  attempt_number: number
  is_successful: boolean
  error_message?: string | null
  duration_ms?: number | null
  tenant_id?: string
  created_at: string
}

export interface WebhookPayload {
  event: 'access_granted'
  timestamp: string
  user: {
    id: string
    email: string
    created_at: string
    email_confirmed_at?: string | null
    last_sign_in_at?: string | null
    user_metadata?: Record<string, unknown>
  }
  product: {
    id: string
    name: string
    slug: string
    description: string
    icon: string
    price: number
    currency: string
    is_featured: boolean
    created_at: string
  }
}

// Payment-related types for admin panel
export interface PaymentTransaction {
  id: string;
  user_id: string;
  product_id: string;
  amount: number;
  currency: string;
  status: 'completed' | 'failed' | 'pending' | 'refunded';
  payment_method: string;
  stripe_payment_intent_id: string;
  refund_id?: string;
  refunded_amount?: number;
  refunded_by?: string;
  refund_reason?: string;
  refunded_at?: string;
  created_at: string;
  updated_at: string;
  user?: {
    email: string;
    full_name?: string;
  };
  product?: {
    name: string;
    type: string;
  };
}

export interface PaymentSession {
  id: string;
  user_id: string;
  product_id: string;
  stripe_session_id: string;
  status: 'pending' | 'completed' | 'expired' | 'canceled';
  amount: number;
  currency: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
  user?: {
    email: string;
    full_name?: string;
  };
  product?: {
    name: string;
    type: string;
  };
}

export interface PaymentStats {
  totalRevenue: number;
  totalTransactions: number;
  totalRefunded: number;
  totalPending: number;
  averageOrderValue: number;
  revenueChange: number;
  transactionsChange: number;
  recentActivity: {
    completedToday: number;
    failedToday: number;
    refundedToday: number;
  };
}

export interface AdminAction {
  id: string;
  admin_id: string;
  action: string;
  target_type: string;
  target_id: string;
  details?: Record<string, unknown>;
  created_at: string;
}

// Refund Request types
export interface RefundRequest {
  id: string;
  transaction_id: string;
  user_id: string | null;
  customer_email: string;
  product_id: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  requested_amount: number;
  currency: string;
  admin_id: string | null;
  admin_response: string | null;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
  // Joined fields
  product_name?: string;
  purchase_date?: string;
  stripe_payment_intent_id?: string;
  /** stripe = refunded through Stripe on approval; bank_transfer = the seller sends it and confirms. */
  refund_method?: RefundMethod | null;
  /** Minor units still refundable on the order. */
  refundable_amount?: number | null;
  /** Minor units an approval without an amount returns (the request, at most the refundable rest). */
  approval_amount?: number | null;
  /** The order's last refund did not complete (the request went back to pending). */
  failed_refund_id?: string | null;
  /** Current status of the order. */
  payment_status?: string | null;
}

export interface RefundEligibility {
  eligible: boolean;
  reason?: string;
  transaction_id?: string;
  product_name?: string;
  amount?: number;
  currency?: string;
  refund_period_days?: number | null;
  days_since_purchase?: number;
  days_remaining?: number | null;
  existing_request_id?: string;
  existing_request_status?: string;
}

export interface UserPurchase {
  transaction_id: string;
  product_id: string;
  product_name: string;
  product_slug: string;
  product_icon: string;
  amount: number;
  currency: string;
  purchase_date: string;
  status: string;
  refunded_amount: number;
  is_refundable: boolean;
  refund_period_days: number | null;
  days_since_purchase: number;
  refund_eligible: boolean;
  refund_request_status: string | null;
  refund_request_id: string | null;
  coupon_discount: string | null;
}

// Variant Groups (M:N relationship)
export interface VariantGroup {
  id: string;
  name?: string | null;
  tenant_id?: string | null;
  created_at: string;
  updated_at: string;
  // Populated when fetching with products
  products?: ProductVariantGroup[];
}

export interface ProductVariantGroup {
  id: string;
  product_id: string;
  group_id: string;
  variant_name?: string | null;
  display_order: number;
  is_featured: boolean;
  created_at: string;
  // Populated when fetching with product details
  product?: {
    id: string;
    name: string;
    slug: string;
    price: number;
    currency: string;
    icon?: string | null;
    is_active: boolean;
  };
}
