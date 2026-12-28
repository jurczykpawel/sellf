# Event Seat Inventory

Event products use `product_sessions`, `product_price_tiers` and `seat_reservations`.
The service-only `event_availability` RPC is the shared availability calculation;
`public_event_availability` returns public presentation for server route callers.
`place_order` locks the selected session, rechecks tier pricing and hold limits, and
calls the private `_place_order_without_event` within the same transaction. Event
line snapshots retain the session and tier identifiers, title and start time.
`event_hold_limits` caps open holds per session: 3 per e-mail and network, 5 per network, 10 per e-mail across networks.
`_order_grant_and_record` confirms seats through `confirm_event_order`; late payments
retain fulfillment and record `metadata.oversold` when inventory cannot be reacquired.
Event authoring replaces `sessions` and nested `tiers` atomically through
`mutate_product_with_audit`; omitted lists remain unchanged. Existing IDs preserve
reservations, and referenced entries cannot be deleted. Admin `event_session_admin`
returns availability, counters and paged participant orders; CSV uses `csv-export`.
`my_event_sessions` returns private online links only for confirmed purchased sessions
matching the signed-in buyer or participant with current product access. Event webhook
lines include session and tier labels from immutable order snapshots. Access mail
checks current account or unclaimed guest entitlement; `prepare_event_mail` updates
only optional event metadata used by Auth templates and clears it for later mail.
Transaction status changes release seats on abandonment, cancellation and full refund. An open dispute keeps the
seat: `my_event_sessions` leaves out the link of a `disputed` order, `event_session_admin` returns `order_status`,
the panel shows the seat as in dispute and the CSV skips it. A dispute closed in a way the seller does not keep
(`dispute_kept_by_seller` false) releases the seat in `apply_payment_dispute`. When the money stays with the seller
(a failed full refund in `restore_order_after_failed_refund`, a won dispute that returns the order to paid),
`confirm_event_order` takes the seat again or marks the order oversold.
Public session presentation is served by `/api/public/products/[slug]/availability`
with live per-IP limits and seller-origin CORS. Catalogue event pricing is refreshed
outside presentation caches. Participant recording claims use `guest_purchases`
with a transaction reference and null Stripe session; claiming participant access
never assigns the buyer transaction to the participant. Full refunds and cancellation
remove participant recording claims and the access granted from them: the claimed product, the composition the order
recorded (`order_bundle_components`; an order without one follows the current bundle) and the participant's keys in
`access_terms`, bundles first.
**Free dates.** An order total of 0 (0 price tier or full-discount code) never opens a payment. `lib/services/free-event-order.ts`
saves the request in `free_grant_contexts.event_order` (guest: magic link; signed in: `grant-access`), and the claim by the
confirmed owner calls `place_free_event_order`: `place_order` (session lock, `sold_out`, `event_price_changed`) and
`complete_offline_order` in one transaction, so a seat exists only after confirmation and one request gives one order.
The order has provider `free` (kind external: no refund, invoice or affiliate accrual; participant reminders still run).
`cancel_free_order` (admin) sets it to `cancelled`; triggers release the seat, the access and the licenses.
`amount = 0` is allowed only for provider `free` and subscription invoices.
Tests: `tests/unit/events/free-registration.integration.test.ts`, `tests/events-storefront.spec.ts`.

Schedule `/api/cron?job=seat-reservations-expire` every minute with the existing
`CRON_SECRET` bearer credential. Event Stripe sessions and holds share a 30-minute expiry.

`event_hold_limits(session, email, network, seats, exclude)` also limits the number of unpaid seats per network (largest
order the quantity module allows, at least 5). An address is typed by anyone, so it is limited by order counts only,
never by seats. The network is `rateLimitSource` (IPv6 /64, also in
`metadata.event_ip`), and no address is one shared network.
