# Payment disputes

`payment_disputes` stores service-only entitlement snapshots and the persisted
consumer outcome. `apply_payment_dispute` locks the payment, suspends account grants
without deleting their IDs, and removes unclaimed guest purchases until resolution.
A grant another source still covers (`access_sources_besides_order`, the same count a refund
uses: another paid order, subscription, bundle or independent grant) keeps that source's term and
is recorded as retained (`retainedVersion`), so refunding that source during the dispute suspends
it and a win restores the disputed period; `accessRevoked` is true only when something was suspended.
Every change a dispute makes to a grant (suspension, retention, win) re-records the grant's state in the
other open disputes that still hold it (`disputes_holding_access`, `record_disputed_access_state`), so
disputes of two orders of one product resolve in any order. Each saved grant keeps its pre-dispute term
(`undisputedExpiresAt`); the term a win restores is that less the periods (`order_access_period`) of the orders
other open disputes still hold, never less than its own order's term (`disputed_access_restore_expiry`), so two
won disputes give back both stacked periods. A dispute with other orders standing retains their stacked sum
(`access_sources_besides_order`, three 30-day orders: 60 days, a win: 90). A refund during disputes re-records each
open dispute's pre-dispute term as the chain of the still standing orders and the orders of all open disputes of
the grant (`access_order_chain_end`), and derives its restore from it by the same `disputed_access_restore_expiry`
(orders A, B, C of 30 days, A and B disputed, C refunded, both won: 60 in any order of events). A grant without an
end before the disputes restores none unless another open dispute holds an order without an end. Disputes
are locked before access rows (as in `revoke_order_product_access`).
A win restores original access dates only while the grant still exists unchanged;
full refunds, manual deletion and ended subscription rights take precedence.
Restored guest purchases carry their original product terms into the normal claim
function; the access trigger applies those dates before capturing its business event.
Licenses whose revocation is still owned by that dispute return after a win; manual/refund decisions take precedence and the signed token and expiry remain unchanged. The signed delivery queue deduplicates each
provider dispute/status. Unmatched events check local product/subscription bindings
through Stripe before requesting redelivery; a confirmed local binding stays
retriable until storage succeeds, while an unrelated product is acknowledged.
A guest purchase stands for the guest's access record: `dispute-handlers.ts` sends `access.updated` for each one a
dispute suspends (`dispute_suspended_guest_access`, the accessRevoked condition per product, `stripe_dispute`) and
for each one a win restores (`restoredAccess`, `dispute_won`), deduplicated per dispute/purchase/product.
`dispute.created/closed` carry `payment.orderNumber`.

# Refund notifications

`payment_refunds` stores each Stripe refund identity and current status;
`payment_refund_events` retains every observed status version until queued.
Service-only RPCs `observe_payment_refund` / `confirm_refund_notification` serialize
observations and retain notification progress. Outgoing `refund.issued` is unique
per refund ID; later transitions use `refund.updated` with `previousStatus` and
`statusVersion`. Webhook queue delivery keys deduplicate endpoint/refund/version.
Partial refunds persist `partially_refunded`; remaining refunds stay available.
Every refund entry point passes `limitNewRefunds`: API keys (`/api/v1/payments/{id}/refund`, API-key
approval of `/api/v1/refund-requests/{id}`) `RATE_LIMITS.ADMIN_REFUND` (10/h per admin); an admin's session (`processRefund`,
`/api/admin/payments/refund`, session approval of a refund request) `RATE_LIMITS.PANEL_REFUND` (50/h per admin, separate bucket). `issueRefund` takes a slot
(`takeRateLimitSlot`) only right before a new Stripe refund or a transfer refund
`record_transfer_refund` would record (no prior `transfer_refunds` row for the request tag); `rate_limited` → 429 + `Retry-After`
(panel: `retryAfterMinutes`, an approval stays `pending`).
Two simultaneous requests with one Stripe idempotency key: the second sees Stripe's `Idempotent-Replayed` answer and the
order already holding that `refund_id` → replay; Stripe `idempotency_key_in_use` → `request_in_progress` (409). Every replay of a full refund (tag found in Stripe, or
`Idempotent-Replayed`) re-runs the idempotent `revokeTransactionAccess` and subscription cancel, so a repeat repairs an
interrupted first request; `refund.issued` is not sent again. The approval route answers `request_in_progress` with 409
and leaves the request `approved`.
A full refund ends the local subscription row (`end_refunded_subscription`); when Stripe answers 404 for it
(`not_in_stripe`), `scheduleSubscriptionCancelAfterFullRefund` sends `subscription.canceled` with `subscription.reason:
'not_in_stripe'` itself (delivery key `<stripeSubscriptionId>:not_in_stripe`, so a repeat or charge.refunded sends no second).
Refunds and lost disputes never touch coupons: `current_usage_count` and `coupon_redemptions` stay (only
`cancel_unpaid_order` / `release_unpaid_transfer` give a use back); documented in docs-site `api.md` Coupons/Refunds.

# Invoicing

`invoicing_config` holds server-only provider settings and an encrypted API token.
`invoices` has one row per transaction; admin reads use RLS, writes use service role.
`issueInvoiceForTransaction(id)` claims a durable attempt before provider calls,
looks up the stable instance/order `oid`, then issues with `oid_unique`.
Purchase fulfillment runs automatic issuance after its completion webhook; existing
invoice references enrich the event. Bank-transfer placement calls the same function
when integrated. Schedule `invoices-retry` each minute; failed attempts back off up
to five tries and interrupted attempts become eligible after ten minutes. The cron
also synchronizes paid status for transfer invoices. Missing transfer invoices are
recovered only from `invoicing_config.auto_since`, reset when auto is enabled or
the provider account changes; manual mode clears it. Corrections remain manual at
the provider, with an admin marker after full refund/cancellation.

# Orders paid outside Sellf (provider kind `external`, history import)

The provider's class comes from the `payment_providers` registry (`payment_provider_kind()` in SQL,
`providerKind()` in `lib/payments/providers.ts`). Such an order is only a record:
`issueInvoiceForTransaction` refuses it (`Order is not invoiceable`) before any provider call; the panel's
invoice section offers no issue/retry (`issuable=false`) but shows an imported invoice's number, link and correction.
An invoice brought over by the import (`import_history_items`) is stored `issued` with `payment_synced=true`, and
`retryInvoices` skips external orders in both its retry and paid-sync queries; `refundMethod()` returns `external`, so a refund is recorded through
`record_transfer_refund` after the seller confirms it (`bankTransferSent`), never sent to Stripe;
`release_transfer_access` then ends only the access in the order's `access_terms` (independent access stays).
`snapshot_refund_policy` saves it as not refundable and `check_refund_eligibility` answers
`product_not_refundable`, so the buyer cannot request a refund (owner decision 14.12).
