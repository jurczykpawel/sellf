# Traditional Bank Transfers

Placement is counted per e-mail and NIP with `checkIdentityRateLimit()`, right before the order is written (a form that fails a check counts nothing): 10 an hour per identity and network, then 40 an hour per identity; 10 requests per 5 minutes per IP stays on top.

The transfer form shows the email length limit next to the address and clears its field summary when the last email, profile or custom field error clears.

**The card payment comes first.** The form waits for the account and for `sessionQueue.settled()`. A change of buyer while waiting stops submission and enables retry. If available, the tab sends the buyer’s `cardSession: { clientSecret, bindingToken }`. A pair bound to neither this account nor a guest returns 403 `CHECKOUT_BINDING`.

For a signed-in buyer the route also reads all pending Stripe Checkout Sessions for this account and product, excluding renewals. A confirmed account also includes guest sessions for the same product and email, signed with the original guest binding. It signs each session ID and checks each distinct session once, starting with the one from the request, then account orders and finally guest orders, newest first in each group. The availability checks can exclude one seat, sale or coupon reservation by session ID, so use the request’s session or, without it, the newest account session. After validation, before order placement, `releaseCheckoutSessions` closes up to five unpaid sessions at a time and releases their holds, including a session Stripe no longer knows. The first paid, processing or bank-approval payment in list order stops placement with 409 `CHECKOUT_PAYMENT_{PAID,PENDING,ACTION}`. The signed-in buyer receives the corresponding `cardSession` for `PaymentCheck`, even with empty tab storage. An unavailable account service, incomplete order lookup or Stripe failure returns 503 without placing an order.

After placement or `CHECKOUT_BINDING` the page forgets the submitted pair. Other failures, including a lost response, keep it for retry as `ownSession` when returning to card payment. Tests in `tests/unit/orders/bank-transfer-placement.test.ts`, `tests/unit/orders/card-release.integration.test.ts`, `tests/unit/checkout/transfer-card-session.test.ts` and `tests/checkout-payment-switch.spec.ts`.

`bank_transfer_config` stores private shop settings; `save_bank_transfer_config` is
admin-only and audits configuration changes without bank details. Buyer profiles
opt in through `bank_transfer_for`; products without a profile cannot use transfers.
The captcha-gated `/api/orders/bank-transfer` shares module and price validation with
online checkout. A non-event order with a different `shownUnitPrice` returns 409 `price_changed` before placement.
The buyer sees the current price and submits again. Managed products cannot use a transfer or quick pay from the signed link.
The pay route checks both the saved mode and the product's current mode before a payment attempt
(see [Tryb płatności](order-placement-and-checkout.md#tryb-płatności)). `bank_transfer_order` serializes unpaid limits per normalized email,
stores transfer instructions and the due date, consumes coupons, and holds event seats
without expiry. **Unpaid limit:** a guest may hold `bank_transfer_max_unpaid_per_email` unpaid orders per
address and network (`metadata.event_ip`, none = one shared), and three times that (at least 10) per address;
a signed-in buyer with a confirmed address is counted by `user_id` only. Orders past `payment_due_at` do not
count. **Coupon:** after `payment_due_at` `release_overdue_transfer_coupons` (part of `transfer-reservations`,
a failure counts as one job error) returns the use and logs `order.coupon_returned`; the order keeps its
amount, and any later completion records the use again, past the limit (`_restore_coupon_redemption`).
**Access:** `bank_transfer_grant_access_on_placement` is off by default (2026.12.6 also switched existing
shops off); placed orders keep their `metadata.access_on_placement`. `transfer_transaction_id` tracks early grants, including guest claims;
cancellation releases claims and seats while retaining prior or other purchase rights.
Admin actions and API v1 `mark-paid`/`cancel` share `operateTransfer`; API keys require
`payments:write`. Payment completion reuses offline fulfillment and leaves early access
in place. Schedule `/api/cron?job=bank-transfer-overdue` daily, `transfer-reservations` every 5 minutes and
`fulfillment-resume` every minute with `CRON_SECRET`; notifications use stable order delivery keys and saved
notification timestamps. Transfer placement schedules automatic invoice issuance with
Next.js `after`; `invoices-retry` recovers missed placement callbacks and synchronizes
receipt dates from `paid_at`. The settings payment tab and product buyer profile
control availability. Checkout shares buyer state across payment methods.
`/order/[orderId]/transfer?token=...` reads one order through an HMAC link valid for
61 days, with no login and no indexing. Auth access mails carry `transfer_text` via
`prepare_event_mail`; each preparation clears older instructions.

**Unpaid transfer lifecycle** (migration `20261110235905_release_2026_11_0_fulfillment_core.sql`): event transfer orders get a seller-configured timed reservation (`reminder_at`/`release_at`,
`bank_transfer_config.reservation_*`, default 24 h / 48 h); `payment_due_at` stays the due-days term. Cron
`transfer-reservations` (every 5 min) sends `order.payment_reminder` + reminder mail, then
`release_unpaid_transfer(id, now)` cancels with `cancel_reason='payment_window_expired'` (seat, coupon and
placement access return) and sends `order.cancelled` + mail. The buyer's one-time "I have sent the transfer"
(`POST /api/orders/bank-transfer/declare`, signed link only) calls `declare_transfer` (+72 h) and emits
`order.transfer_declared`. An invoice issued by Sellf (trigger `invoice_holds_transfer`) sets `invoice_hold_at` and extends a timed
reservation: `release_at` = the later of `release_at` and `payment_due_at`; then the order is cancelled like any
reservation, the result carries `invoice_correction_required`, and only an `issuing` invoice delays it. Events
report `reservation: timed` for it. A seller's `invoice-issued` mark (`operateTransfer` /
`POST /api/v1/payments/:id/invoice-issued`), orders without a timed reservation and invoices from before
2026.12.6 have no `release_at`: no expiry, only cancellation releases them (`order.invoice_issued`).
A transfer received after cancellation is never auto-completed: the admin accepts it with
`admin_bank_transfer_order(..., p_accept_cancelled => true)` and a reason (order price, coupon re-used even
past its limit, seat re-taken or `oversold`), which emits `order.reopened` then `purchase.completed`.
Every `order.*` payload carries `payUrl` (`buildOrderPayLink`), `reservation`, the lifecycle timestamps and
`customer.locale`. Mails go through `sendOrderNotice` (`transfer_placed | payment_reminder | order_cancelled`,
once per order via `*_mail_sent_at`, failed deliveries retried by the cron); subjects switch on `mail_kind`
in `supabase/config.toml`. **Online payment from the pay link** (`lib/orders/quick-pay.ts`,
`POST /api/orders/[orderId]/pay`): unpaid → Stripe hosted Checkout for the saved amount (`settle`); a cancelled
order cannot be paid by the buyer (`order_cancelled`). One open attempt per order (`order_payment_attempts`, 30 min,
idempotency `sellf-quickpay-<attempt>`); an open attempt blocks release. The Stripe webhook routes objects with
`metadata.sellf_payment_attempt` to `handleQuickPayEvent`; completion keeps `payment_provider='bank_transfer'`,
sets `settled_via='stripe'` and the PaymentIntent (refunds reconcile as for card orders). A payment arriving after
an admin mark-paid becomes `duplicate` and is refunded automatically (`sellf-dup-refund-<attempt>`).
A refund or dispute of a pay-link payment that is not stored yet (`pendingPaymentResult`: our marker and an attempt
that is not `completed`/`duplicate`) is answered with 500, so Stripe redelivers it after the completion.
A refused `placed`, `reminder` or `cancelled` notice is counted in `notice_mail_attempts`: the first retry is the next
cron run, later ones wait as payment confirmations do (`notice_mail_retry_at`), and the 30th refusal keeps the claim for
the administrator's manual retry. A change of the order status starts the count over.
`transfer_mail_sent_at` records successful delivery for `fulfillment-resume`. Sellf does not send its own transactional emails: Auth magic
links remain the email channel, and sellers may send messages from `order.placed`.

Transfer operation validation returns HTTP 400 with message arrays keyed by field in `error.details`. The `invoice-issued` route ignores its request body.
