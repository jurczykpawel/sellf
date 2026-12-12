# Order placement primitives

`place_order(jsonb,jsonb)` stores a version-1 pricing snapshot and its lines atomically;
only service_role can call it. Stripe orders start pending; bank transfers start
awaiting_payment with local tax snapshots and redeem a reserved coupon immediately.
`cancel_unpaid_order(uuid,text)` cancels unpaid transfers, returns the coupon once,
and records the reason through `log_admin_action`. The one-time Elements checkout uses the typed `placeOrder` wrapper and shared snapshot
builder; embedded checkout retains the legacy Stripe path. List prices remain in `total_price`; `discounted_total` stores
major units after coupon. Guest purchases additionally support `transaction_id`.
`_order_grant_and_record` shares access grants, bundle components, saved bump durations,
guest recording, quantity counters and explicit coupon modes. Stripe completion uses
exact saved pricing for snapshot orders and retains legacy validation otherwise;
its result reports `pricing_source`. `complete_offline_order(uuid,numeric)` locks an
awaiting transfer, checks its saved amount and completes it once without consuming
the coupon again. These helpers are service-only. Confirmed guest claiming joins
by `transaction_id`, falling back to the session only for legacy guest rows.
Paid-order fulfillment accepts a Stripe or offline provider context. Stripe callers
use `fulfillStripeOrder`; offline uses saved line tax and the transaction UUID for
license orders and delivery, adding `orderId` and `orderNumber` to its payload.
The affiliate worker uses offline creation time and mode from the transaction.
Subscription checkout keeps buyer metadata on Stripe when no pending payment row
exists; one-time checkout still requires its pending row. Dynamic subscription
intents carry server-written product, user and subscription metadata. Invoice
completion fills missing order buyer details from the subscription's Checkout
Session or PaymentIntent, without blocking fulfillment on enrichment errors.
Only buyer fields are mirrored to subscription metadata for later invoices.

# Product checkout profiles

`products.checkout_profile` is nullable presentation and data collection configuration;
`lib/checkout-modules` owns its strict versioned grammar and module validation. Product
mutations validate the complete candidate and GUS availability, and profile changes
record `product.checkout_profile.update` in audit metadata. Profile submissions use
`set_payment_order_details` (service role, pending row, quantity checked against the
main snapshot line). Details merge by key; buyer retains E0 fields, phone and quantity
use `{v,value}`, and participants use `{v,people}`. Order details are bounded to 64KiB
for up to 100 participants. Stripe metadata removes personal fields and preserves technical fields and flags.
Quantity is validated against the saved profile before session creation, included in the
client session signature and retained in the main snapshot line. Stripe charges each
whole discounted line once and labels multiple units with `× N`. The profile UI lives
beside checkout components and uses the existing module values. Completion records
`order_details.details_missing` when required profile modules were not collected;
access and payment completion continue normally.

# Guest Checkout to Registered User Flow

1. Guest purchases product → stored in `payment_transactions` with email
2. `guest_purchases` table links email to purchase
3. User later registers with the same email and confirms it
4. `handle_new_user_registration()` claims on confirmed INSERT; `handle_user_email_confirmation()` claims on NULL → confirmed UPDATE
5. Access granted via `user_product_access` table

This pattern allows purchasing before account creation, critical for conversion optimization. Guest payment metadata migrates before the claim attaches transactions to the account. Subscription-created passwordless accounts remain pending; subscription access is deferred by `defer_subscription_access_until_confirmation()` and restored for active/trialing subscriptions on confirmation.

# Participants added after payment ("add later")

A product whose checkout profile has `participants` with `required: true` and `allow_later: true` lets the buyer
pay with an empty list. The paid order then awaits participants (`order_awaits_participants`). Cron
`participants-reminders` (every 15 min) mails the buyer at most twice (`mail_kind=participants_needed`): 24 h after purchase
(`participants_mail_sent_at`) and, for products with an event session, 2 days before it (`participants_reminder2_sent_at`;
it supersedes a pending first reminder; dateless products get only the first), via `list_participants_reminders_due`,
with a signed link `/{locale}/order/:id/participants?token=` (`lib/orders/participants-token.ts`, 180 days; the
signed-in owner needs no token). `POST /api/orders/participants` validates like checkout and calls
`submit_order_participants`, which stores the list once and commits `order.participants_updated` to `business_events`
in the same transaction. Sellers see waiting orders in the payments page panel (`list_orders_missing_participants`).
