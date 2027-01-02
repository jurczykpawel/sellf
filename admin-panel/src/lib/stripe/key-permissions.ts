/**
 * Stripe restricted-key (rk_) permission registry — the single list of what Sellf
 * needs from a seller's Stripe key.
 *
 * Consumers: the setup wizard (Step3CreateKey, Step4EnterKey), key validation
 * (verifyStripeKeyPermissions) and the docs table in docs-site configuration.md.
 * `tests/unit/lib/stripe/key-permissions.test.ts` scans every Stripe SDK call in
 * src/ and fails when a call needs a permission this registry does not grant.
 *
 * Permission names follow https://docs.stripe.com/keys/permissions-reference
 * (GET = read, POST/DELETE = write; refunds use the charge permission).
 *
 * @see src/lib/actions/stripe-config.ts
 * @see src/components/stripe/steps/Step3CreateKey.tsx
 */

import type Stripe from 'stripe'

export type StripeKeyAccess = 'read' | 'write'

/** required: core features break without it; recommended: Sellf works, one convenience is lost. */
export type StripeKeyPermissionLevel = 'required' | 'recommended'

export interface StripeKeyPermission {
  /** Stable id, also the i18n key under `stripe.keyPermissions`. */
  id: string
  /** Resource name as shown in the Stripe Dashboard restricted-key editor. */
  dashboardName: string
  /** Permission prefix from Stripe's permissions reference (`<prefix>_read` / `<prefix>_write`). */
  stripePermission: string
  access: StripeKeyAccess
  level: StripeKeyPermissionLevel
  /** Stripe SDK resource paths this permission covers, e.g. `checkout.sessions`. */
  sdkResources: readonly string[]
  /**
   * Read-only call proving the key can read the resource (no objects created).
   * Absent when the resource is checked by the connection test instead.
   */
  readProbe?: (stripe: Stripe) => Promise<unknown>
  /** Hidden from the wizard when every key has it (checked by the connection test). */
  shownToSeller: boolean
}

export const STRIPE_KEY_PERMISSIONS: readonly StripeKeyPermission[] = [
  {
    id: 'charges',
    dashboardName: 'Charges',
    stripePermission: 'charge',
    access: 'write',
    level: 'required',
    sdkResources: ['charges', 'refunds'],
    readProbe: s => s.charges.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'customers',
    dashboardName: 'Customers',
    stripePermission: 'customer',
    access: 'write',
    level: 'required',
    sdkResources: ['customers'],
    readProbe: s => s.customers.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'checkout_sessions',
    dashboardName: 'Checkout Sessions',
    stripePermission: 'checkout_session',
    access: 'write',
    level: 'required',
    sdkResources: ['checkout.sessions'],
    readProbe: s => s.checkout.sessions.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'payment_intents',
    dashboardName: 'Payment Intents',
    stripePermission: 'payment_intent',
    access: 'write',
    level: 'required',
    sdkResources: ['paymentIntents'],
    readProbe: s => s.paymentIntents.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'subscriptions',
    dashboardName: 'Subscriptions',
    stripePermission: 'subscription',
    access: 'write',
    level: 'required',
    sdkResources: ['subscriptions'],
    readProbe: s => s.subscriptions.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'invoices',
    dashboardName: 'Invoices',
    stripePermission: 'invoice',
    access: 'write',
    level: 'required',
    sdkResources: ['invoices', 'invoicePayments'],
    readProbe: s => s.invoices.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'disputes',
    dashboardName: 'Payment Disputes',
    stripePermission: 'dispute',
    access: 'read',
    level: 'required',
    sdkResources: ['disputes'],
    readProbe: s => s.disputes.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'products',
    dashboardName: 'Products',
    stripePermission: 'product',
    access: 'write',
    level: 'required',
    sdkResources: ['products'],
    readProbe: s => s.products.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'prices',
    dashboardName: 'Prices',
    stripePermission: 'price',
    access: 'write',
    level: 'required',
    sdkResources: ['prices'],
    readProbe: s => s.prices.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'tax_rates',
    dashboardName: 'Tax Rates',
    stripePermission: 'tax_rate',
    access: 'write',
    level: 'required',
    sdkResources: ['taxRates'],
    readProbe: s => s.taxRates.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'payment_method_configurations',
    dashboardName: 'Payment Method Configurations',
    stripePermission: 'payment_method_configurations',
    access: 'read',
    level: 'required',
    sdkResources: ['paymentMethodConfigurations'],
    readProbe: s => s.paymentMethodConfigurations.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'webhook_endpoints',
    dashboardName: 'Webhook Endpoints, Event Destinations',
    stripePermission: 'webhook',
    access: 'write',
    level: 'recommended',
    sdkResources: ['webhookEndpoints'],
    readProbe: s => s.webhookEndpoints.list({ limit: 1 }),
    shownToSeller: true,
  },
  {
    id: 'tax_settings',
    dashboardName: 'Tax Settings, Registrations',
    stripePermission: 'tax_settings',
    access: 'read',
    level: 'recommended',
    sdkResources: ['tax.settings', 'tax.registrations'],
    readProbe: s => s.tax.settings.retrieve(),
    shownToSeller: true,
  },
  {
    // GET /v1/account identifies the key's own account; the connection test makes this
    // call before any permission probe, so a key that reaches the probes already has it.
    id: 'account',
    dashboardName: 'Account',
    stripePermission: 'account',
    access: 'read',
    level: 'required',
    sdkResources: ['accounts'],
    shownToSeller: false,
  },
]

/** Permissions the seller sets in the Stripe Dashboard (wizard, docs). */
export const SELLER_STRIPE_KEY_PERMISSIONS = STRIPE_KEY_PERMISSIONS.filter(p => p.shownToSeller)

/** Write access cannot be proven without creating objects in Stripe; the seller confirms it. */
export const WRITE_PERMISSIONS_TO_CONFIRM = SELLER_STRIPE_KEY_PERMISSIONS.filter(p => p.access === 'write')

/**
 * Required Write permissions (registry ids) the seller has not confirmed for this key. The one
 * rule for the wizard and Settings: a restricted key is verified only when this is empty and
 * every Read probe passed. Secret keys (sk_) have every permission, so nothing to confirm.
 * Unknown ids in `confirmed` are ignored, so a stale client cannot confirm what it never showed.
 */
export function unconfirmedWritePermissions(keyPrefix: string, confirmed: readonly string[]): string[] {
  if (!keyPrefix.startsWith('rk_')) return []
  const given = new Set(confirmed)
  return WRITE_PERMISSIONS_TO_CONFIRM.filter(p => p.level === 'required' && !given.has(p.id)).map(p => p.id)
}

/**
 * Identifies what the registry asks the seller to grant (resource, access, level). A saved
 * restricted key stores the version it was verified against; any change to the grants
 * changes the version, so keys checked against an older registry are asked for a recheck.
 */
export function stripeKeyPermissionsVersion(registry: readonly StripeKeyPermission[]): string {
  const canonical = registry
    .map(p => `${p.id}:${p.stripePermission}:${p.access}:${p.level}`)
    .sort()
    .join('|')
  // FNV-1a (32 bit): a short stable id, not a security boundary.
  let hash = 0x811c9dc5
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export const STRIPE_KEY_PERMISSIONS_VERSION = stripeKeyPermissionsVersion(STRIPE_KEY_PERMISSIONS)

export interface SavedStripeKeyStatus {
  key_prefix: string
  permissions_verified: boolean
  permissions_registry_version: string | null
}

/**
 * True when a saved restricted key was not verified against the current registry, or its last
 * check found missing permissions. Secret keys (sk_) have every permission.
 */
export function needsStripeKeyRecheck(config: SavedStripeKeyStatus): boolean {
  if (!config.key_prefix.startsWith('rk_')) return false
  return !config.permissions_verified || config.permissions_registry_version !== STRIPE_KEY_PERMISSIONS_VERSION
}
