# Payment disputes

The admin payment dialog loads each dispute through `getPaymentDetailSections` with independent error handling. It shows the stored status and optional minor-unit amount and currency from `payload.dispute`, sharing labels with reconciliation. Stripe dispute IDs stay on the server.

`payment_disputes` stores service-only entitlement snapshots and the persisted
consumer outcome. `apply_payment_dispute` locks the payment, saves each account grant as it was before
the dispute (`account_access`, IDs kept) and removes unclaimed guest purchases until resolution. Every
dispute event first writes the order and dispute status and then recomputes each saved grant
(`recompute_product_access`, see temporal-access.md): an order with an open or lost dispute does not
stand, a won one stands again, so any order of disputes, refunds, purchases and outcomes ends where counting
the standing purchases from zero does (three 30-day orders, A and B disputed, C refunded, both won: 60;
A won and B lost: 30). A grant with no source left is paused at the latest `suspended_at` of its open disputes, never before
the grant start (`access-paused-by-dispute.ts` recognises the buyer's paused access by that same end); `accessRevoked` is true while a saved grant is paused. Saved
pre-dispute ends only cap subscription-owned access and a bundle access no order backs. Disputes are locked before
access rows (as in `revoke_order_product_access`).
`public.dispute_kept_by_seller(status)` is the only place that decides whether a dispute ended with the money at the
seller: `won`, or `warning_closed` (a bank inquiry Stripe closed without a chargeback). Sellf treats both as
final: a later event of the same dispute is ignored, a new dispute of the order suspends access again. One exception:
after `warning_closed` the same dispute ID with a status without `warning_` is a chargeback: the row is reopened in
place and suspends like a new dispute (`dispute.reopenedAt`, part of the guest `access.updated` delivery keys); once a
dispute is a chargeback, `warning_*` events are skipped. An order that added its own period to an access a
subscription holds is part of the snapshot too. Every SQL rule calls it (pinned by `dispute-inquiry.integration.test.ts`), so below and in
temporal-access.md "won" means both. TypeScript reads the recorded payload (`accessRevoked`, `restoredAccess`), not the status;
`reason` stays `dispute_won` for both and `dispute.status` tells them apart.
`prevented` is a closed dispute lost by the seller; `appeal_needs_response` and `appeal_under_review` are open
disputes (https://docs.stripe.com/api/disputes/object). An unknown status is refused.
A win of a subscription payment also opens access that never opened because of the dispute (e-mail confirmed while it
was open), unless the dispute saved a grant for that product, so a removal by hand stays. A restored license of a
cancelled subscription ends no later than its paid period.
A win restores access only from what still stands; full refunds, manual deletion, an administrator's
later deadline and ended subscription rights take precedence.
Restored guest purchases carry their original product terms into the normal claim
function; the access trigger applies those dates before capturing its business event.
Queue the deduplicated `dispute.closed` notification before mail registration. Demo mode skips the mail.
When an outcome restores licenses for guests or account holders (including accounts confirmed during the dispute), `handleChargeDispute` reads current keys by PaymentIntent and checks
`license_mail_is_current` before calling `mailOrderLicenses` with the order locale and receipt. While `fulfillment_pending`, compare issued keys
with license-enabled products on the order lines and granted components. Only keys that are current one by one go into the mail. Leave an incomplete set to fulfillment
only within 3 days of `charge.created` (while Stripe can redeliver the payment); schedule a license check in `auth_mail_retries` for that deadline before acknowledging the win. The worker re-reads the order and sends the current keys under the same receipt.
Keys are looked up by every order reference (transaction, session, PaymentIntent, invoice: subscriptions use the invoice).
A complete set can go out immediately, even after the plain link expired. Fulfillment and dispute replay share the order's
`claim_license_mail` receipt. A registration failure requests webhook retry, a refused send stays in the auth mail queue.
See `tests/unit/license-keys/won-mail.integration.test.ts`.

Except for refunded or cancelled orders, the payment stays disputed while any dispute is open or lost.
The last seller win sets the status from the refunded amount and restores keys still owned by any of the order's winning disputes.
It also takes over the account and guest access the order's other disputes had saved: a later dispute finds that access
already suspended, so its own snapshot is empty.
See the two-dispute cases in `dispute-restoration.integration.test.ts`; manual/refund decisions take precedence and the signed token and expiry remain unchanged. The signed delivery queue deduplicates each
provider dispute/status. Unmatched events check local product/subscription bindings
through Stripe before requesting redelivery; a confirmed local binding stays
retriable until storage succeeds, while an unrelated product is acknowledged.
A guest purchase stands for the guest's access record: `dispute-handlers.ts` sends `access.updated` for each one a
dispute suspends (`dispute_suspended_guest_access`, the accessRevoked condition per product, `stripe_dispute`) and
for each one a win restores (`restoredAccess`, `dispute_won`), deduplicated per dispute/purchase/product.
`dispute.created/closed` carry `payment.orderNumber`.

For a product with [access renewal](temporal-access.md#access-renewal-after-expiry) enabled, a full refund
keeps the expired access row if another valid period remains. An unresolved dispute on the same grant
prevents an offer even when the dispute opened after expiry.

# Refund notifications

The seller's answer: `decide_refund_request` and `process_refund_request` copy it into `refund_requests.buyer_message`;
every reopening (`decide_refund_request`, `create_refund_request`, `restore_order_after_failed_refund`) clears it.
"My Purchases" shows it for an approved or rejected request. `authenticated` cannot read `admin_response` (notes
taken before 2026.12.7 may be private). Test: `tests/unit/refund-buyer-message.integration.test.ts`.

Sale units (#174): `_order_grant_and_record` records in `sale_unit_counts` what an order added to each
`sale_quantity_sold`, only for lines whose saved price in the product currency equals `sale_price` (an unknown price
counts). The trigger `adjust_sale_units` (`move_sale_units()`) is the only place that returns them (`refunded`) and takes
them again after a failed refund (also back to `disputed`). Triggers fire in name order and it must stay before the
access-releasing ones: a refund locks product then access, as a purchase does. `reset_sale_quantity_sold` deletes the
rows, and orders from before 2026.12.7 have none. Tests: `tests/unit/holds/sale-counter.integration.test.ts`.

For every full Stripe refund, a failed access revocation (including a bump or bundle component) returns HTTP 500 before notification. Redelivery retries revocation even when the order is already refunded.
On replay of the same full refund, refund.issued derives payment.statusBefore from the refunded total
minus that refund, for both direct and managed orders.

`payment_refunds` stores each Stripe refund identity and current status;
`payment_refund_events` retains every observed status version until queued.
Service-only RPCs `observe_payment_refund` / `confirm_refund_notification` serialize
observations and retain notification progress; both lock `payment_refunds` before `payment_refund_events`.
A notification error in `issueRefund` is logged, never returned: the money is back and the Stripe delivery
sends the unconfirmed version. Outgoing `refund.issued` is unique
per refund ID; later transitions use `refund.updated` with `previousStatus` and
`statusVersion`. Webhook queue delivery keys deduplicate endpoint/refund/version.
Partial refunds persist `partially_refunded`; remaining refunds stay available.
Both writers of a Stripe refund take the status from `getOrderStatusAfterRefund` (`disputed` stays unless the whole
amount went back) and compare the status they read, so a concurrent dispute forces a retry.
`revokeTransactionAccess` reads the accounts itself, after the status is stored (`payment_transactions.user_id` and
`claimed_by_user_id` of the order's guest purchases), and removes guest purchases last;
`claim_guest_purchases_for_user` locks the orders before the guest purchases, so a claim sees the stored status.
`decide_refund_request` changes a request only while it has `p_expected_status`; the reopening after a failed Stripe
call names its own approval (`p_decided_at`) and is skipped when a refund of the request exists (`refundExists`).
An approval reopens only when Stripe cannot have the refund (any failure before the create call, or a refusal);
a lost answer (`outcome_unknown`: connection or Stripe API error) keeps it `approved`.
`issueRefund` shortens the order note to `REFUND_NOTE_MAX_LENGTH`; the request keeps the whole answer.
A payment held without an order is refunded by `record_held_payment_refund` (locked row, only without an order:
amount, and `resolution: refunded` when full); the completion RPC locks that record and refuses after any refund.
Every refund entry point passes `limitNewRefunds`: API keys (`/api/v1/payments/{id}/refund`, API-key
approval of `/api/v1/refund-requests/{id}`) `RATE_LIMITS.ADMIN_REFUND` (10/h per admin); an admin's session (`processRefund`,
`/api/admin/payments/refund`, session approval of a refund request) `RATE_LIMITS.PANEL_REFUND` (50/h per admin, separate bucket). `issueRefund` takes a slot
(`takeRateLimitSlot`) only right before a new Stripe refund, or when
`record_transfer_refund` called without `p_has_slot` answers `limit_required` (a new refund), and then calls it again; `rate_limited` → 429 + `Retry-After`
(panel: `retryAfterMinutes`, an approval stays `pending`).
Two simultaneous requests with one Stripe idempotency key: the second sees Stripe's `Idempotent-Replayed` answer and the
order already holding that `refund_id` → replay; Stripe `idempotency_key_in_use` → `request_in_progress` (409). Every replay of a full refund (tag found in Stripe, or
`Idempotent-Replayed`) re-runs the idempotent `revokeTransactionAccess` and subscription cancel, so a repeat repairs an
interrupted first request; `refund.issued` is not sent again. A replay answers what its own refund left (W442), not the
order as read: Stripe from the refund list (that refund and older ones, without failed/canceled; `findRepeatedRefund`),
a recorded refund from `transfer_refunds.status_after` / `total_refunded_after` saved when it was recorded. The approval route answers `request_in_progress` with 409
and leaves the request `approved`.
A full refund ends the local subscription row (`end_refunded_subscription`); when Stripe answers 404 for it
(`not_in_stripe`), `scheduleSubscriptionCancelAfterFullRefund` sends `subscription.canceled` with `subscription.reason:
'not_in_stripe'` itself (delivery key `<stripeSubscriptionId>:not_in_stripe`, so a repeat or charge.refunded sends no second).
Refunds and lost disputes never touch coupons: `current_usage_count` and `coupon_redemptions` stay (only
`cancel_unpaid_order` / `release_unpaid_transfer` give a use back); documented in docs-site `api.md` Coupons/Refunds.

## Managed Payments refunds and disputes

Resolve a Link refund or dispute through the PaymentIntent, even with empty metadata. An own managed
intent whose Checkout session is still invisible needs redelivery. For a stored paid managed order,
`shouldWaitForManagedFulfillment` delays a refund or dispute webhook only when the order is
`completed`, `fulfillment_pending` is true and the Stripe charge is less than 24 hours old.
Use `charge.created` in Unix seconds. Card payments leave `paid_at` empty. Process changes immediately
for disputed or refunded orders (including partial refunds) and older charges. An already stored
dispute status and outcome can finish notification immediately, including a repeated `won` after the
order returned to `completed`. A failed access revocation on a full managed refund requests redelivery before
notification. The retry reuses the saved refund version and audit entry.

During fulfillment capture the managed tax snapshot before reconciling early disputes, so the dispute carries the same fields as the purchase
and a suspended license starts revoked. Keep the same access, failed-refund restoration, guest,
refund request and affiliate rules as direct sales. A Dashboard refund leaves an existing pending
request pending. The buyer flow hides the request for a fully refunded purchase.

`refundInitiatorFromStripe` selects `stripe_webhook` for external refunds. Only for managed orders,
`apply_managed_external_refund` compares the prior totals and Stripe state, updates the order, calls
`observe_payment_refund` and audits each new version in one transaction. Pass the returned observations
to the existing notification loop. Sellf-initiated refunds keep the panel/API limits, request tag and
audit path. `apply_payment_dispute` compares the prior status under the payment lock and audits accepted
managed changes. Both external entries leave `performed_by` empty and store only action, order number,
Stripe ID, amount, currency and status. See `tests/unit/payment/managed-events.integration.test.ts`.

# Invoicing

`invoicing_config` holds server-only provider settings and an encrypted API token.
`invoices` has one row per transaction; admin reads use RLS, writes use service role.
A converted order in another currency than PLN sets `InvoiceInput.exchangeCurrency`; Fakturownia sends
`exchange_currency: PLN`, `exchange_kind: nbp` (no rate date). Providers declare `exchangeCurrencies`;
`issueInvoice` refuses with a reason when the needed one is missing.
`issueInvoiceForTransaction(id)` claims a durable attempt before provider calls,
looks up the stable instance/order `oid`, then issues with `oid_unique`.
The panel and `POST /api/v1/payments/{id}/invoice` (`payments:write`, MCP `issue_payment_invoice`) share `requestInvoice`, which records `issue_requested` before manual issuance and links `issue_failed` to it on failure, including the API key ID when applicable.
A transient buyer write failure defers the purchase webhook and automatic invoice until payment
verification or Stripe redelivery saves the buyer. This happens before the first invoice attempt.
Subscription events defer their own `invoice.paid` delivery and keep the original Stripe invoice.
Purchase fulfillment runs automatic issuance after its completion webhook; existing
invoice references enrich the event. Bank-transfer placement calls the same function
when integrated. Schedule `invoices-retry` each minute; failed attempts back off up
to five tries and interrupted attempts become eligible after ten minutes. The cron
also synchronizes paid status for transfer invoices. Missing transfer invoices are
recovered only from `invoicing_config.auto_since`, reset when auto is enabled or
the provider account changes; manual mode clears it. Corrections remain manual at
the provider, with an admin marker after full refund/cancellation.

## Managed Payments documents

Link issues the buyer document even when the shop retains tax responsibility. In
`lib/invoicing/service.ts`, check the transaction's saved mode before contacting the provider.
Automatic issuance and retries skip managed orders. A manual request returns `linkDocument`,
translated by the panel. Cron excludes managed orders from retries and paid synchronization.
`issuedInvoice` also excludes them when enriching queued events. The API's `invoice-issued`
operation records an external document for a bank transfer only. NULL keeps direct behavior.
Changing a product's mode after checkout has no effect on existing documents.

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

After a refund decision removes the dialog opener, focus returns to the request row after refresh or to the page heading if the request is no longer listed.
