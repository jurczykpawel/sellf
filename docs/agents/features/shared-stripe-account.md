# Shared Stripe account (instance marker)

**Webhook secret and env key (2026.12.6):** with `STRIPE_SECRET_KEY` the stored signing secret is used only when the
row's `key_prefix` / `key_last_4` match that key (a row naming no key counts), or the key retrieves the registered
endpoint from Stripe, which renames the row (`lib/stripe/webhook-secret-key.ts`; a miss is remembered for a minute).
Otherwise the env secret applies and the panel shows the webhook as not registered. "Check permissions again" keeps the secret for
a new key only after that key retrieved the endpoint from Stripe.

Several installations may share one Stripe account, so every Stripe Checkout Session, PaymentIntent,
subscription and refund Sellf creates carries `metadata.sellf_instance` (`stripeInstanceMetadata()` /
`getStripeInstanceId()` in `src/lib/stripe/instance-marker.ts`: SHA-256 of `SELLF_INSTANCE_ID` when set,
else of `telemetry_state.instance_id`, 32 hex). A database copy restored from a dump that can reach the
same Stripe account MUST set its own `SELLF_INSTANCE_ID` before the first start and no aliases. Identity changes
only explicitly: a moved installation whose identifier changed lists its previous markers (or the previous
`SELLF_INSTANCE_ID` / telemetry id) in `SELLF_INSTANCE_ALIASES` (`isOwnStripeMarker`). After the signature
check, `/api/webhooks/stripe` runs `gateEventByInstance` (`instance-gate.ts`): own marker (current or alias) →
always processed; any other marker → 200 skipped without reading the database (a local copy of the order does
NOT make it ours); no marker + one-time payment for a product id absent here, or a pay-link attempt absent
here → 200 skipped; a DB/config error while deciding → 5xx for every event type. Unmatched refunds/disputes read the underlying payment's
marker (`pending-payment.ts`). Our paid event for a deleted product is recorded in `admin_actions`
(`stripe_payment_needs_reconciliation`, `src/lib/stripe/payment-reconciliation.ts`; one row per payment via a
partial unique index, kept by `cleanup_old_admin_actions`), shown in the payments dashboard and acknowledged.
Our paid event for an existing but inactive/archived product is fulfilled (`allow_inactive_product_param` of
the completion RPC = own marker). For an own payment the completion RPC never rejects a charge that no longer
matches the product (promotion ended/price changed, order bump deleted, product currency changed, PWYW minimum
raised) or its saved order: when the charge is not below what is required (or equals the price of an ended
promotion) it completes the order at Stripe's amount, grants as usual and calls `_record_payment_reconciliation`
(reason on the order + the same reconciliation record with the order number; the coupon that can no longer be
counted uses it too). An unexplained underpayment, a PWYW charge below the minimum or another currency is held:
the RPC returns `reconciliation_reason`, the webhook records it without an order (`recordHeldPayment`), grants
nothing and answers 200 (owner decision 29.11, W362: a data state, the seller decides; transient failures and a
failed record write stay 500). A later completion of that payment adds its order to the record
(`_attach_order_to_held_payment`, or `_record_payment_reconciliation` ON CONFLICT DO UPDATE); `charge.refunded` for a
payment with a record and no order answers 200 and a full refund resolves the record (`resolution: 'refunded'`,
hidden from the list) via `resolveRefundedPaymentWithoutOrder`. Unmarked payments keep the old rejections. Any new Stripe create call for a payment object must spread the marker
(guard: `tests/unit/stripe/instance-marker.test.ts`).

For one-time Managed Payments, `lib/payment/managed-order.ts` also checks the session and the saved
order. A Payment Link without a local marker or order is acknowledged with 200 for both
`checkout.session.completed` and `payment_intent.succeeded`. A local marker on either object or a
stored managed order identifies a payment to retry while the session or order is unavailable.
When the session lookup is empty, check the saved PaymentIntent ID for an unmarked payment.

An unmatched refund or dispute for a managed intent carrying this installation's marker also
needs redelivery while the session lookup is empty. See `lib/stripe/pending-payment.ts`.

Dashboard and payment summaries use `is_test_payment` (also a computed field on admin reads). A completed quick payment uses the linked attempt. Renewal invoices persist Stripe's explicit `invoice_livemode` separately from the legacy default. Unknown modes count toward revenue.
