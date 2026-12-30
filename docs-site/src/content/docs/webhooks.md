---
title: "Webhooks"
description: "Sellf delivers events to customer-configured HTTPS endpoints with HMAC-signed payloads, automatic retry, a per-tenant dead-letter queue, and an admin…"
---

Sellf delivers events to customer-configured HTTPS endpoints with HMAC-signed payloads, automatic retry, a per-tenant dead-letter queue, and an admin Replay UI. The model deliberately mirrors what Stripe, Paddle, and Lemonsqueezy do.


A full subscription refund ends that subscription immediately. Other active subscriptions, separate one-time purchases and independent free or administrator grants for the same product keep their access. Starting a new paid period for the ended subscription requires a new purchase. A won dispute, or a bank inquiry closed without a chargeback, restores the original entitlement, including a guest purchase confirmed while the dispute was open.

## Signing secret

Sellf shows the full signing secret only once: in the response that creates the
endpoint (`POST /api/v1/webhooks`) and in the response to a secret rotation. Copy it
into your receiver's secret store right away. The panel shows it in a window with a
**Copy** button; after you close the window it is gone.

Every other read returns the secret in short form, the prefix and the last 4
characters, for example `"secret": "whsec_…a1b2"`. This applies to
`GET /api/v1/webhooks`, `GET /api/v1/webhooks/{id}`, the `PATCH` response, the
webhook list and edit form in the panel, and the MCP tools. The short form lets you
check which secret a receiver uses without exposing a value that could sign a fake
delivery. Deliveries, retries and test sends are still signed with the full secret.
If you did not save the secret, rotate it to get a new full value.

If `PATCH /api/v1/webhooks/{id}` cannot read the webhook back after the update, it
answers `500` (or `404` when the webhook was deleted in the meantime) instead of `200`
with missing fields (since 2026.12.7). After a `500` the change may already be saved:
read the webhook to check.

Sellf stores every signing secret encrypted with the instance `APP_ENCRYPTION_KEY`,
so a database backup or copy does not contain a value that can sign a delivery.
Secrets saved by versions before 2026.12.2 are encrypted at the first start after
the update and keep their value: receivers need no change. A readable secret written
directly to the database later is encrypted within about 30 seconds. Keep `APP_ENCRYPTION_KEY`
together with your database backups. If a restored database runs with a different
key, deliveries fail with `Signing secret decryption failed` until you rotate the
secret of each endpoint.

If you roll back to 2026.12.1 on a database already updated to 2026.12.2, existing
endpoints keep delivering, but creating a new webhook endpoint returns an error
until you update to 2026.12.2 again.

## Signing secret rotation

In **Webhooks → Edit**, choose **Generate new secret** and confirm. Alternatively,
call `POST /api/v1/webhooks/{id}/rotate-secret` with an admin session or an API key
with `webhooks:write`. No request body is required. A successful response is
`{ "data": { "id": "…", "secret": "whsec_…" } }`.

The replacement and audit entry are committed atomically. The new secret is
encrypted at rest and returned in full only in this response; the panel keeps it
visible until you close the edit dialog. Copy it to your receiver's secret store now.
Later reads return it in short form (`whsec_…a1b2`). If you lose it, rotate again.

**The old secret is invalidated immediately, with no grace period.** Coordinate
rotation with your receiver and replace its verification secret immediately.
Deliveries can fail during the change. Requests already in flight may still carry
the previous signature; newly loaded deliveries, including retries and test sends,
use the current secret. Rotation does not re-sign an HTTP request already sent.
After updating the receiver, send a test and retry failed deliveries as needed.
Delivery IDs and payloads stay the same: keep deduplicating on `id`.

If the response is lost after the operation commits, the old secret still stops
working. Generate another secret and install the value returned by that request.
Do not automatically repeat rotation requests: each successful call replaces the
secret again.

## Event payload

Every delivery carries this envelope:

```json
{
  "id": "5cb0a355-840e-4d73-8ab9-34137a763c39",
  "event": "purchase.completed",
  "timestamp": "2026-05-23T12:34:56.789Z",
  "data": { /* event-specific */ }
}
```

### Delivery identity and deduplication

Delivery is **at least once**. Sellf persists a delivery before making the HTTP
request. Each endpoint receives its own stable UUID in the top-level `id` and the
`X-Sellf-Delivery-Id` header. Automatic retries and manual retries reuse that ID
and the stored event data. Payload customization cannot replace or remove `id`.
This is an additive envelope field; the existing `event`, `timestamp`, `data`, and
signature format stay the same.

**Deduplicate on this id.** Verify the existing `X-Sellf-Signature` against the
raw body, check that the header ID equals the signed payload ID, and store the ID
with your receiver's work in one database transaction. A duplicate already handled
successfully should return a 2xx without sending another email or repeating other
work. A timeout or an interrupted sender after your endpoint accepts a request
can cause another HTTP attempt with the same ID.

For purchases, one logical delivery is recorded per order/event/endpoint; renewed
subscriptions use the invoice ID as their order identity. A failed license attempt
or interrupted fulfillment is recovered by a subsequent event or verification.
An order recorded as completed does not imply its delivery has finished.

### Who issues the document?

**Issue your own invoice only when `documentIssuer` is `shop`.** Read the following fields in
`order` for `purchase.completed` and in `payment` for `refund.issued`, `refund.updated`,
`dispute.created` and `dispute.closed`.

| Field | Direct sale | Managed Payments |
| --- | --- | --- |
| `salesMode` | `direct` (including older orders) | `managed` |
| `documentIssuer` | `shop` | `link` |
| `taxLiability` | `null` | `stripe`, `shop` or `review` |
| `presentmentAmount` | `null` | Buyer amount in minor units, or `null` |
| `presentmentCurrency` | `null` | Buyer currency, or `null` |

With `salesMode` set to `managed`, Stripe sells through Link, including when the shop handles tax.
For example, an order for 500 PLN keeps `amount: 50000` and `currency: "PLN"` even if the buyer
paid 98.36 GBP (`presentmentAmount: 9836`, `presentmentCurrency: "GBP"`). Use `refund.amount` for
the amount of an individual refund.

### Exchange fields of a converted order

`order` in `purchase.completed` and `payment` in refund and dispute events carry these fields. They are `null` when the buyer paid in the product currency. `amount`, `grossTotal`, `netTotal`, `taxTotal` and `refund.amount` stay what was charged, in the paid currency.

| Field | Example | Meaning |
|---|---|---|
| `baseAmount` | `10004` | Value of the order in the product currency (minor units) at the order's rate, before refunds |
| `baseCurrency` | `"PLN"` | Product currency |
| `exchangeRate` | `"0.2298162"` | 1 unit of `baseCurrency` in the paid currency, margin included |
| `exchangeRateMid` | `"0.22531"` | Rate without the margin |
| `exchangeMarginBps` | `200` | Margin in basis points |
| `exchangeRateSource` | `"ecb"` | `ecb`, `exchangerate-api`, `fixer` or `fixed` |
| `exchangeRateAt` | `"2026-12-18T15:00:00.000Z"` | Date of the rate |

An automation that adds up revenue in the product currency reads `baseAmount` (and `amount` when `baseAmount` is `null`). The share of a refund is `baseAmount × refund.totalRefunded / amount`, rounded.

### `purchase.completed` — VAT tax snapshot

For Stripe Tax on the product page, `purchase.completed` includes
`data.order.taxMismatch` for a one-time purchase and `invoice.paid` includes
`data.invoice.taxMismatch` for the first invoice of a new subscription.
The field appears only when the paid session differs from the details Sellf
accepted for tax calculation. Values are `country` (buyer country), `tax_id`
(VAT number) or `both`. Flag the order for review and keep the paid amount
and access unchanged. Renewals omit this field.

Each `product` and every `bumpProducts[]` entry, plus the `order`, carry a tax
snapshot captured from Stripe at purchase. **All amounts are in minor units**
(cents/grosze), matching `order.amount`:

```json
{
  "product": {
    "id": "…", "name": "…", "slug": "…", "price": 10000, "currency": "PLN",
    "net": 10000, "tax": 2300, "gross": 12300,
    "vatRate": 23, "vatExempt": false,
    "taxBehavior": "exclusive", "taxabilityReason": "standard_rated"
  },
  "bumpProducts": [ { "id": "…", "net": 5000, "tax": 0, "vatRate": null, "vatExempt": true } ],
  "order": { "amount": 17300, "netTotal": 15000, "taxTotal": 2300 }
}
```

- `vatRate` is the single applied rate, or `null` when a line has **0 or multiple**
  tax components (Stripe Tax can split jurisdictions — the full breakdown is on
  `/api/v1/payments` `line_items[].tax_breakdown`).
- `vatExempt: true` marks a **"zwolniony / zw."** line — distinct from a 0% rate. It
  reflects the seller's per-product exemption **only in `local` tax mode**. Under Stripe
  Tax (`stripe_tax`) Stripe is the sole authority on taxability, so `vatExempt` is always
  `false` and the real reason lives in `taxabilityReason` (a domestic "zw." status never
  suppresses VAT Stripe legitimately charges in another jurisdiction).
- `taxBehavior` is `inclusive` / `exclusive`; `taxabilityReason` carries Stripe's
  reason in `stripe_tax` mode (`reverse_charge`, `customer_exempt`, `zero_rated`, …).
- Tax totals and `order.taxSnapshotStatus` are always present; unavailable values are `null`.
  The status (`none` / `captured` / `partial` / `unavailable` / `local`) distinguishes no VAT from missing tax data.

#### Bundles & licenses

When the purchased `product` is a **bundle** (a product that grants access to several component
products), `purchase.completed` also carries the granted components and any issued license keys:

```json
{
  "product": { "id": "…", "name": "Bundle: …", "slug": "…", "net": 19900, "tax": 0, "…": "…" },
  "bundleComponents": [
    { "id": "…", "name": "Course …", "slug": "course-…", "price": 149, "currency": "PLN", "icon": "🤖" }
  ],
  "licenses": [
    { "productId": "…", "token": "<signed-license>", "kid": "…", "jwksUrl": "https://…/api/licenses/jwks?seller=…", "expiresAt": null }
  ]
}
```

- `bundleComponents[]` lists the component products the buyer gained access to through the bundle.
  In tax mode 1a the bundle is a **single** line item carrying its own VAT — components are **not**
  separately taxed lines, so they carry basic product detail without a per-line tax snapshot. The
  field is `[]` for non-bundle purchases.
- Each `licenses[]` entry includes `expiresAt` (ISO 8601 UTC or `null` for a perpetual license), so receivers do not need to decode the token to learn its expiry.
- `licenses[]` carries one entry per product in the order that has license issuance enabled — the
  purchased product itself **and/or** any bundle components. It is omitted when no product in the
  order issues a license.
- **⚠️ Breaking change:** `licenses[]` **replaces** the previous single `license` object. A consumer
  that read `data.license` must switch to `data.licenses[]` (e.g. `data.licenses[0]`).
- **Per-product webhook scoping:** a bundle purchase fires for the bundle **and** every component
  product id, so an endpoint scoped to a component still receives the event.

#### Free bundles

When a buyer claims a bundle priced at zero or uses a 100% coupon, `lead.captured` includes
`data.licenses[]` for all issued keys, including the bundle’s own key if enabled. Each entry
has the same fields as in `purchase.completed` (`productId`, `token`, `kid`, `jwksUrl`, `expiresAt`).
Sellf omits the array when no keys were issued. `data.license` still refers only to the
claimed product. If only components issue keys, this field is absent. A single free product
continues to use only `data.license`.

#### Transfer order paid online

A bank-transfer order the buyer paid by card from the order page (possible only while it awaits payment, never after cancellation) sends `purchase.completed` with
`order.settledVia: "stripe"` and the Stripe `order.paymentIntentId` (use it to reconcile or refund);
a transfer booked by the seller has `settledVia: "bank_transfer"` and `paymentIntentId: null`.
A card purchase also has `settledVia: "stripe"`. `order.currency` is an upper-case ISO 4217 code (`"PLN"`), as in `refund.issued` and the transfer events.
`customer.firstName` / `lastName` fall back to the buyer recorded in `orderDetails.buyer`.

#### Purchase source

`purchase.completed` carries `attribution` when the order has a recorded source
([Purchase sources](/purchase-attribution/)). It is frozen at purchase and never contains the ad
click id itself:

```json
"attribution": {
  "channel": "email", "firstChannel": "paid_social", "kind": "payment", "mode": "stored",
  "last": { "source": "listmonk", "medium": "email", "campaign": "mail-05", "content": "cta-1", "term": null,
            "utm_id": null, "referrer_host": null, "landing_path": "/offer", "at": "2026-11-03T10:00:00.000Z" },
  "first": { "source": "facebook", "medium": "paid_social", "campaign": "autumn", "…": "…" },
  "sessionsCount": 3, "daysToPurchase": 4, "clickIdType": null, "deviceClass": "mobile", "country": "PL",
  "affiliateMemberId": null
}
```

### `invoice.paid` — subscription VAT snapshot

`invoice.orderId` and `invoice.orderNumber` identify the Sellf order recorded for this
invoice; `invoice.stripeInvoiceId` retains the Stripe invoice identity.

Recurring subscription charges emit `invoice.paid` (not `purchase.completed`). It carries
an **order-level** VAT snapshot plus the buyer's faktura details, snapshotted by Stripe onto
each invoice at purchase (so they don't change if the buyer later edits their profile):

```json
{
  "event": "invoice.paid",
  "invoice": {
    "stripeInvoiceId": "in_…", "amountPaid": 123.00, "currency": "PLN",
    "net": 100.00, "tax": 23.00, "vatRate": 23,
    "taxBehavior": "exclusive", "taxabilityReason": "standard_rated",
    "taxSnapshotStatus": "captured",
    "nip": "PL1181697228", "taxIdType": "pl_nip", "taxIdCountry": "PL", "companyName": "Firma Sp. z o.o.",
    "address": "ul. Przykładowa 123", "city": "Warszawa", "postalCode": "00-000", "country": "PL"
  }
}
```

- **⚠️ Units differ from `purchase.completed`.** `invoice.paid` amounts (`amountPaid`, `net`,
  `tax`) are in **MAJOR units** (whole currency, e.g. `123.00`) to match `amountPaid`, whereas
  `purchase.completed` uses **minor units** (cents). An integration consuming both events must
  scale accordingly.
- `nip` / address fields appear only for B2B (a tax id on the invoice); `net`/`tax`/`vatRate`
  only when tax was captured (`taxSnapshotStatus: captured`).
- `invoice.paid` `vatRate` is the percentage of the Stripe tax rate applied to the invoice. When Stripe
  gives none, it is worked out from the rounded `net` and `tax`; it is `null` with no or several tax components.
- `taxIdType` (`pl_nip`, `eu_vat`, `other`) and `taxIdCountry` follow the company country and
  appear next to `nip` in both `invoice.paid` and `purchase.completed` (`invoice` object); both are
  `null` when there is no tax id. Profile checkouts also store `tax_id_type`, `tax_id_country`
  and, with the optional VIES check, `tax_id_vies` on `orderDetails.buyer`.
- Standard checkout (without a profile): `invoice` appears when the buyer ticked "I want a company
  invoice". `needsInvoice` is then `true` even without a tax id — an organization without a NIP or a
  company outside the EU sends `nip: null` with its name and address. When the shop collects a
  different invoice recipient (Settings → Store → Invoice recipient, or
  `PATCH /api/v1/settings/checkout`), `invoice.recipient` carries it in the stored snake_case format
  (`v`, `differs: true`, `company_name`, `nip`, `address`, `postal_code`, `city`, `country`,
  `tax_id_type`, `tax_id_country`); it is absent otherwise. Additive: existing fields are unchanged.

For an `invoice.paid` receiver to extend access, use `data.subscription.stripeSubscriptionId`,
`data.invoice.stripeInvoiceId`, `data.product.id`, `data.customer.userId`, `amountPaid`,
`currency` and `paidAt`. `data.subscription` also carries `status` and `stripeCustomerId`,
as in `subscription.created`. The subscription also carries `currentPeriodStart` and
`currentPeriodEnd` (ISO 8601 UTC) from the **paid invoice's recurring line** for that
subscription. They are omitted if no unambiguous non-proration line with a valid period
exists. Do not infer paid access from delivery time or a later subscription update.

For `subscription.canceled` and `subscription.updated`, `subscription.endedAt` is
Stripe's actual `ended_at`, while `canceledAt` is the cancellation/request timestamp.
`endsAt` is the access deadline, using the period confirmed by a **paid invoice** for
cancellation without a refund, even when Stripe terminates immediately. An unpaid renewal
never extends it. Without a confirmed paid period, immediate cancellation falls back to
`ended_at` or `canceled_at`; scheduled cancellation reports null. Terminal/scheduled updates
use the same deadline in `currentPeriodEnd`. Refunded access ends immediately; `endedAt`
still describes Stripe's termination independently of the access deadline.

A full refund of a subscription payment ends the subscription in Sellf even when Stripe no longer
has it (for example, it was deleted with its test clock), so Stripe never reports its end. From
2026.12.2 Sellf then sends `subscription.canceled` itself, once, with `subscription.reason:
"not_in_stripe"`; `canceledAt`, `endedAt` and `endsAt` are the moment Sellf ended it. Every other
`subscription.canceled` comes from Stripe and has no `reason`.

Since 2026.12.7, integrations should read unchanged quantities, price IDs and billing dates from the current subscription. They no longer appear in `previousAttributes` or `changedFields`.

`subscription.updated.previousAttributes` holds only the **previous values of normalized
fields that changed** — `status`, `cancelAtPeriodEnd`, `cancelAt`, `canceledAt`, `endedAt`,
`trialEnd`, `currentPeriodStart`, `currentPeriodEnd`, `quantity`, `stripePriceId` (camelCase,
dates as ISO 8601 UTC) — and `changedFields` lists their names. Raw Stripe objects (`items`,
`plan`, invoices) are never forwarded. A Stripe update that changes only fields outside this
list (for example the latest invoice or payment method right after checkout) sends no
`subscription.updated`, so `changedFields` always names at least one field.

`subscription.renewal_upcoming` arrives **3 days before the renewal** (`invoice.nextPaymentAttempt`,
or the period end). Stripe announces the upcoming invoice as soon as the renewal enters the
account's window — on many accounts right after checkout, including a 7-day trial — so Sellf
stores the warning and emits it when due. A subscription cancelled, set to cancel at period end
or no longer active by then gets no warning. When the renewal is already within 3 days the
warning goes out immediately.

When a subscription ends **without a refund**, existing access and invoice licenses expire
at the paid period end, emitting `access.expired` and `license.expired`. A changed license
deadline emits `license.updated`. Previously issued tokens retain their signature: consumers
must refresh the CRL, which includes orders whose ledger deadline has elapsed. Full or partial
refunds after cancellation end that subscription's access and revoke its invoice licenses immediately, including later
refunds. Only the refunded payment's license carries `revocationReason: "refund"`; licenses of the
subscription's other, paid invoices end with `subscription_cancelled`. Separately purchased access and administrator grants remain. A credit balance or pending proration alone is not proof of a money refund; Stripe
refund webhooks reconcile the refund ledger. Disputes still suspend access immediately.
Subscriptions ending **unpaid** (`unpaid` or `incomplete_expired`) retain `access.revoked` /
`license.revoked` with `revocationReason: "expired"`.

A subscription's end takes away only what that subscription gave: access from another running subscription, a separate
purchase, a bundle or an administrator stays. These ending events apply to the stored buyer also when the price was
changed in Stripe or the Stripe customer was deleted.

When you revoke access by hand (panel or API), the running subscription no longer gives it back: renewals,
cancel and resume leave it revoked until you grant access again. A subscription bought later works normally.
The subscription itself keeps billing in Stripe. When you remove the access in the panel, **Remove** asks whether to [stop the payments too](/custom-checkout/#removing-access-from-a-subscriber); after removing it through the API, cancel the subscription in Stripe if the buyer should stop paying.

### `refund.issued` — refund + credit-note VAT

`payment.orderNumber` is the Sellf order number for the refunded payment (`null` when
unavailable); `payment.id` keeps the Sellf transaction ID.

Fired exactly once per refund (full or partial, from any path): per Stripe refund ID, or per recorded bank
transfer refund. `refund.method` is `"stripe"`, `"bank_transfer"` or `"external"` (an order paid outside Sellf, e.g.
brought over by a [history import](/import-history/), whose refund the seller made there and recorded in Sellf;
otherwise like a bank transfer refund); a bank transfer refund (an order paid by
transfer, sent back by the seller and confirmed in Sellf) has `stripeRefundId: null`, a Sellf `transferRefundId`,
`status: "succeeded"`, `statusVersion: 1` and no later `refund.updated`. For both methods `reason` is the reason
chosen from the list (`duplicate`, `fraudulent`, `requested_by_customer`; an approved buyer request sends
`requested_by_customer`); the seller's own note stays with the order and the request. A Stripe refund with
`fraudulent` also makes Stripe add the card and the buyer's e-mail to your Radar block list, so the panel warns before
you choose it. Carries the VAT breakdown of the
refunded amount so you can issue a credit note (faktura korygująca):

```json
{
  "event": "refund.issued",
  "payment": { "id": "…", "amount": 12300, "currency": "PLN", "statusBefore": "completed", "statusAfter": "refunded" },
  "refund": {
    "method": "stripe", "stripeRefundId": "re_…", "amount": 6150, "currency": "PLN",
    "reason": "requested_by_customer", "status": "succeeded",
    "isFullRefund": false, "totalRefunded": 6150, "refundedAt": "…",
    "source": "stripe_webhook",
    "net": 5000, "tax": 1150, "vatRate": 23,
    "vatExempt": false, "taxabilityReason": "standard_rated"
  }
}
```

- All amounts are in **minor units** (cents/grosze), matching `payment.amount` — like
  `purchase.completed`, unlike `invoice.paid`.
- `amount` is the full amount of this Stripe refund; `totalRefunded` is the cumulative processor total. A partial refund sets `payment.statusAfter` to `partially_refunded` in this payload, the database and payments API.
- `stripeRefundId` identifies the Stripe refund and `status` is its actual processor
  status (`pending`, `requires_action`, `succeeded`, `failed`, or `canceled`), never inferred
  from the payment status. A receiver confirming a full refund must check `status ===
  "succeeded"`, `isFullRefund`, and `totalRefunded >= payment.amount` with a positive payment.
  Later status changes use `refund.updated`, never a second `refund.issued`.
  Repeated identical observations do not create another delivery. Payment details at
  `GET /api/v1/payments/{id}` include `refund.id`, `refund.status` (null if not observed),
  and cumulative `refund.amount` in minor units.
- `net` / `tax` / `vatRate` are the refund's VAT split — present only when the original order
  had a tax snapshot. Across a sequence of partial refunds the credited `tax` sums exactly to
  the order's VAT. `vatRate` is the rate recorded on the order lines when they share one
  (for example `23`). A mixed-rate order reports the blended rate. An order without rate lines
  (subscription invoices) reports the simplest rate the rounded totals allow, so `23` and not `22.99`.
- A refunded **subscription payment** adds `subscription` (`id` = Sellf subscription,
  `stripeSubscriptionId`, `stripeCustomerId`) and `payment.stripeInvoiceId` (the paid invoice).
  Its `payment.sessionId` is `null`: `sessionId` names only a Stripe Checkout session. One-time
  payments are unchanged.
- `source` names who started the refund: `admin` (panel), `api` (`POST /api/v1/payments/{id}/refund`),
  `refund_request` (an approved buyer request), `duplicate_payment` (Sellf refunded automatically a second
  payment for an order that was already paid or cancelled) or `stripe_webhook` (created outside Sellf, for example
  in the Stripe Dashboard). Sellf records the initiator on the Stripe refund, so the source stays
  correct when Stripe's own refund webhook is processed first. A refund started by an administrator or with an API
  key also carries `initiatedByAdminId`, the id of that administrator account; use it only for your own records.
- `vatExempt: true` marks a **"zw."** order (legal exemption) — distinct from a 0% rate — and
  `taxabilityReason` carries Stripe's reason under Stripe Tax (`reverse_charge`, `customer_exempt`,
  …). Both are omitted when not applicable. Use them to label the credit note correctly.

### `refund.updated` — processor status transitions

Each later status transition of a refund produces one `refund.updated` with the same
customer/product/payment bindings and `refund.stripeRefundId`, `previousStatus`,
`status`, `statusVersion`, full refund `amount`, `currency`, `totalRefunded`, and
`isFullRefund`. `payment.statusAfter` describes the resulting payment state.
For example pending → succeeded keeps the same refund ID, advances statusVersion
from 1 to 2, and sends the full amount. It does not represent another monetary refund
or credit note; VAT adjustments belong to `refund.issued`. Status versions and pending
notifications are persisted, and each endpoint/version has one durable delivery key.
Receivers should retain the highest `statusVersion` per refund ID and ignore older
versions; deliveries and retries may arrive out of order.
`failed` and `canceled` are final, as in Stripe: after one of them no later
`refund.updated` arrives for that refund, even when older Stripe events are delivered
late. `succeeded` can still change to `failed` or `requires_action`.
When a full refund fails or is canceled, Stripe returns the money to the seller's balance
and Sellf gives the order back what the refund took: the payment reads `completed` again
(`payment.statusAfter`), the buyer's access returns with its original term (an
`access.granted` event follows), a guest purchase can be claimed again, and licenses revoked
by that refund are restored (`license.restored`). Subscription orders stay cancelled, because
the full refund cancelled the Stripe subscription; **Payments** says so at the order (paid,
subscription cancelled, access removed). **Payments** shows the failed refund on the
order, and `GET /api/v1/payments` returns `refund.status`. Sellf gives the order back once per
failed refund: a redelivered Stripe notification keeps access or licenses the seller removed
by hand after that. The approved refund request whose approval made the failed refund returns
to `pending` once (`refund.requested` with `statusBefore: "approved"`) and waits for a new
decision; other requests of the order, and orders refunded by hand without a request, keep
their requests unchanged.

### `dispute.created` / `dispute.closed` — payment disputes

These signed events are available for every product, independently of issued licenses
or the `license.revoked` event. Subscribe to the corresponding incoming Stripe events
`charge.dispute.created` and `charge.dispute.closed` on existing Stripe endpoints.
New endpoints registered by Sellf include them automatically.

`data.dispute` carries `stripeDisputeId`, `stripeChargeId`, the actual Stripe `status`
(`needs_response`, `under_review`, `won`, `lost`, etc.), `reason`, `amount` in minor
units, uppercase `currency`, and `createdAt` (ISO 8601 UTC). `data.payment` identifies
`id` (the Sellf transaction), `orderNumber` (since 2026.12.2), `sessionId`, `paymentIntentId`, `stripeInvoiceId`,
`subscriptionId`, original `amount` and `currency`. `data.product.id` and
`data.customer.userId` / `email` bind it to the buyer. Subscription purchases also
include `data.subscription.id` and `stripeSubscriptionId` when available.

`accessRevoked` and `accessRestored` describe the persisted dispute decision.
Created and lost disputes suspend the access this payment gave. `accessRevoked: true` means
an entitlement was actually suspended; it is `false` when the buyer keeps every product of the
order through another source (for example a second paid order of the same product; a refunded,
cancelled or disputed order of the same e-mail does not count), and when the order no longer gave access
before the dispute (fully refunded or cancelled). A bank inquiry (`warning_needs_response`, `warning_under_review`)
suspends the access like a dispute; when it ends without a chargeback, `dispute.closed` carries `status: "warning_closed"`,
the money stays with you and everything below that applies to `won` applies to it too (since 2026.12.2; earlier versions kept the access suspended).
`prevented` counts as a closed dispute you lost, and `appeal_needs_response` / `appeal_under_review` as an open one.
A subscription with a disputed or fully refunded payment opens no new access, also when the buyer confirms their
e-mail; a won dispute opens it. A restored license of a cancelled subscription ends with its paid period.
An inquiry that becomes a chargeback keeps the access suspended until the chargeback is decided, also when the
inquiry had already closed as `warning_closed`: the chargeback suspends the access and licenses again and sends
`dispute.created` or `dispute.closed` with its status (`dispute.reopenedAt` is set).
A lost dispute of an order bump bought on top of a cancelled subscription's paid time removes only that order's period.
After `won` or `warning_closed`, the payment returns to its
previous state (`completed` or `partially_refunded`) and access retains its original
expiry. `accessRestored: true` means an entitlement actually returned; a full refund,
a manually deleted grant, an elapsed term or an ended subscription prevents restoration.
Guests recover their original unclaimed purchase. Its saved term also applies when it is
claimed later, even if the product duration has changed. Repeated delivery never extends access.
If another dispute on the payment is open or lost, `payment.statusAfter` stays `disputed` and licenses suspended by any of these disputes return only after the seller wins them all.
`licenseRestored` and `restoredLicenses` report the actual changed licenses, retaining
their original expiry and token. A manual revocation or refund prevents restoration.
Licenses already revoked before this tracking was introduced are not restored automatically. Receivers should use `accessRestored`
and `payment.statusAfter`, rather than inferring access from `won` or `warning_closed` alone.
`dispute.restoredAccess` lists each entitlement that actually returned, with
`productId`, `userId` (null for a guest), `grantedAt` and `expiresAt` (null for
permanent access). Guest entries also carry `guestPurchaseId`. Apply this list:
a manually removed main grant may stay absent while a purchased add-on returns.
Access that opens for the first time after the win is not a return: when a guest confirms their account while the
payment of their subscription is disputed, `dispute.closed` has `accessRestored: false` and an empty `restoredAccess`,
and `access.granted` announces the access.
For a subscription bought by a guest who has not confirmed an account, the source of truth is `subscription.*` and `invoice.paid` (subscription charges do not send `purchase.completed`); `access.*` events follow only after the account is confirmed (the guest purchase is claimed).

A guest buyer (purchase not yet claimed) gets the same `access.updated` events as a signed-in one, with
`customer.userId: null` and `access.id` = `guestPurchaseId`: the suspension (`reason: "stripe_dispute"`,
`revocationReason: "dispute"`, `statusBefore: "active"`, `statusAfter: "revoked"`, since 2026.12.2), once per
dispute, product and purchase, only for a purchase still within its term and not kept by another unclaimed purchase,
and the return after a win or a closed inquiry (`reason: "dispute_won"` for both, `statusAfter: "active"`). Both name the order in `sourceOrder`.
A full refund of an unclaimed one-time purchase removes the guest’s ability to claim it without sending an `access.*` event, even after a closed inquiry.

When a failed refund makes an existing account access record active again, Sellf sends `access.updated` with `access.statusAfter: "active"`. If Sellf recreates a deleted record, it sends `access.granted`. For a regular purchase, `reason: "purchase"` can therefore appear without a new sale. `sourceOrders` lists matching orders. If exactly one matches, `sourceOrder` contains that order. Otherwise it is `null`.

### `license.issued` / `license.expired` / `license.updated` — Pro

`license.issued` is sent once for every license Sellf records, whatever the path:
purchase, free product, manual issuance in the panel, or `POST /api/v1/licenses`
(`license.issuanceSource` is `purchase`, `manual` or `api`). `license.expired` is sent
once when an active license passes `expiresAt` (checked every 30 seconds by the
business-event cycle); revoked licenses do not expire again. A license that gets a new
`expiresAt` after it expired (for example an extended access grant) sends `license.expired`
again when it passes the new date.
`license.issued.customer` contains `email` and `userId` (`null` for a guest).
`license.issued` additionally includes `licenseKey`, the signed token needed to deliver a key to the buyer.
`license.updated` carries `licenseKey` too: the key that is valid now. The other license lifecycle events never contain the token. Treat the signed webhook body as confidential;
do not write keys to application logs. License subscriptions and dispatch remain Pro-gated.
Supabase buyer emails are optional; manual/API `sendEmail: true` also respects the shop switch.
See [Buyer emails](/buyer-emails/) for the channel policy.

A license issued for an order with an open or lost dispute is recorded as revoked by
that dispute: you receive `license.issued` followed by `license.revoked` with
`dispute.stripeDisputeId`, and `purchase.completed.licenses[]` omits it. A win or a closed inquiry
restores it (`license.restored`).

In `license.issued` and `license.updated`, `license.expiresAt` is the expiry saved for the license when the
message is sent, together with `licenseKey`: an access extension made before delivery shows its new date.

`license.updated` reports a changed license expiry deadline, including cancellation without
a refund. Its `license.expiresAt` is the ledger deadline, and `licenseKey` carries the key that is
valid now. For a subscription the signed token is unchanged. For a license issued with a manual
access grant, a later access end (for example extending it by a few days) re-signs the key with the new
expiry (same order, issue time and claims), so `licenseKey` is the new key to deliver; the previous
key still verifies offline until its own expiry. An earlier access end replaces the license instead:
the old license is revoked (`license.revoked`, `revocationReason: "manual"`, its order goes on the
CRL, so the old key stops working once your verifier refreshes the CRL) and a new license with the
shorter expiry and the next order of the grant (`access_<grant>.<n>`) is issued (`license.issued`
with the new `licenseKey`).

### `license.reissued` — Pro

Sent once for every license signed again after the seller revoked its signing key and chose to send
new licenses. The data is that of `license.updated`, with `licenseKey` (the new key to deliver, added at
delivery time) and `previousKid`, the ID of the revoked key. The old key no longer verifies. With buyer
emails off, deliver the new key from this webhook.

### `license.revoked` / `license.restored` — Pro

Full refunds, order cancellations and chargebacks revoke every license of the order, including order bumps and bundle components. Each changed license produces its own `license.revoked` event. Quick-pay and offline transfer orders use the same rule. Partial refunds keep licenses active. Revoking one license by hand (panel or `DELETE /licenses/{id}`) revokes every license of its order in the same way, because a license key carries the order and not the single license; the panel names the products before it asks to confirm. Historical signed `license.order` claims and CRL hashes stay unchanged.

Each actual revocation-status change creates a committed notification. Repeating
an unchanged status creates no extra event. Both subscriptions and dispatch require
the Pro license-notification feature; the license state itself is updated regardless
of the shop's current plan.

Both payloads identify `license.id`, `order`, `email`, `tier`, `domain`,
`issuanceSource`, `issuedAt`, `expiresAt`, `revokedAt`, the product and `crlUrl`.
`license.order` is the raw claim signed into the token (payment intent `pi_…`, checkout session,
renewal invoice `in_…`, offline order id or `api_…`); `license.orderId` and `license.orderNumber`
name the Sellf order behind it (null for manual/API issuance without an order). All `license.*`
events carry these fields.
`revocationReason` (top level and `license.revocationReason`) says why the license stopped
working: `refund` (full refund), `dispute`, `manual` (panel or `DELETE /api/v1/licenses/{id}`),
`order_cancelled` (the order was cancelled; since 2026.12.2, before it said `manual`), `subscription_cancelled` or `expired` (subscription ended unpaid); it is null while the license is active. Expiry is a separate event
(`license.expired`).
Restoration adds `license.restoredAt`; an associated dispute appears as
`dispute.stripeDisputeId`. The signed token is never included. The original token
can be used again after its revocation is removed; an expired token stays expired.

On either event, invalidate any cached CRL bucket and fetch the current bucket,
then check the token signature and original expiry. The CRL endpoint returns
`Cache-Control: no-store`. Clearing revocation does not extend an expiry date.
To keep a dispute-revoked license revoked even after a win, choose **Keep license
revoked** in issued-license settings. Revocations from earlier versions have no
recorded dispute owner and require a separate seller decision.

### Endpoint payload customization — Pro

An endpoint can send only some sections of `data` and add extra top-level fields.

- **Field selection** (`payload_field_selection`) lists top-level keys of `data`, for example
  `["customer", "order"]` for `purchase.completed` or `["payment", "refund"]` for `refund.issued`.
  `null` sends the whole `data`. Each event keeps only the listed keys it has. Saving refuses an
  empty list and names that are not top-level keys of any event (such as `customer.email`) with
  `400 INVALID_INPUT` and `details.payload_field_selection`. In the panel, the checkboxes show the
  sections of the endpoint's events; unchecking one leaves the other events' sections in place.
- **Extra fields** (`custom_payload_fields`) are added next to `id`, `event`, `timestamp` and
  `data`, which they cannot replace. Text values can use placeholders: `{{email}}`,
  `{{first_name}}`, `{{last_name}}`, `{{amount}}` (minor units), `{{amount_major}}`,
  `{{currency}}`, `{{product_name}}`, `{{product_slug}}`, `{{order_id}}` and `{{custom_<id>}}`.
  In `refund.issued` and the dispute events the order placeholders come from `data.payment`
  (`{{order_id}}` is the payment ID, `{{amount}}` and `{{currency}}` the paid amount). A dotted
  path reads a text or number from `data` directly, for example `{{refund.amount}}` or
  `{{customer.locale}}`. A placeholder without a value becomes an empty string.

Size limits for extra fields, checked when they are saved: a JSON object of at most **16 KB**, **50 fields**, **5 levels** of nesting and **100** `{{…}}` placeholders. The error names the limit. Endpoints saved earlier keep delivering, and editing their other settings does not recheck the fields.

### Headers

| Header | Notes |
|--------|-------|
| `Content-Type` | `application/json` |
| `X-Sellf-Event` | Event name, e.g. `purchase.completed` |
| `X-Sellf-Delivery-Id` | Stable delivery UUID, equal to the top-level payload `id`. Deduplicate on this id. |
| `X-Sellf-Signature` | `t=<unix_seconds>,v1=<sig>` — `v1` is `HMAC-SHA256(secret, "<t>.<raw_body>")` as lowercase hex. The send timestamp `t` is **inside** the signature (replay-resistant), and `v1=` is versioned so the algorithm can rotate. |
| `X-Sellf-Retry-Attempt` | Present on attempts 2 through max; integer (`"2"`, `"3"`, …) |
| `X-Sellf-Retry` | `"true"` on legacy admin Resend (the old `/retry` endpoint) |
| `User-Agent` | `Sellf-Webhooks/<version>` (since 2026.12.2; a `User-Agent` custom header replaces it) |

Redirects are not followed: an endpoint that answers `3xx` fails the delivery with the message that it answered with a redirect; save the final URL. Other transport failures (DNS, refused or closed connection, TLS certificate, timeout) are named the same way, also for events that carry buyer data.

The event time stays in the payload body (`timestamp`).

> **Breaking change (v2026.6.4):** `X-Sellf-Signature` switched from a bare body-only hex digest to the timestamped, versioned `t=…,v1=…` scheme below, and the separate `X-Sellf-Timestamp` header was removed (the timestamp is now part of the signed value). Update receivers to the verifier below.

### Signing verification (Node example)

```js
import crypto from 'crypto';

// Reject deliveries whose signed timestamp is too old (replay protection).
const TOLERANCE_SECONDS = 5 * 60;

function verify(rawBody, signatureHeader, secret) {
  // Parse "t=<unix>,v1=<sig>"
  let t = null;
  let v1 = null;
  for (const part of signatureHeader.split(',')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 't' && /^\d+$/.test(value)) t = Number(value);
    else if (key === 'v1') v1 = value;
  }
  if (t === null || !v1) return false;

  // Reject stale / replayed timestamps.
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > TOLERANCE_SECONDS) return false;

  // Recompute over `${t}.${rawBody}` and constant-time compare.
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(v1, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

## Retry policy and DLQ

When a delivery fails (network error, non-2xx response, SSRF block) the worker retries with exponential backoff before declaring the delivery permanently failed:

| Attempt | Delay before next retry |
|--------:|------------------------:|
| 1 → 2   |                    1 min |
| 2 → 3   |                    5 min |
| 3 → 4   |                   30 min |
| 4 → 5   |                    2 hrs |

After the 5th failed attempt the delivery enters the **dead-letter queue** (status `permanently_failed`). It stays there until an admin clicks **Replay** in `/dashboard/webhooks/deliveries`, at which point the attempt counter resets to 0 and the row goes back to `pending_retry` with `next_retry_at = NOW()` for the worker to pick up.

**Webhook deliveries** opens on permanently failed deliveries. Choose a status and use **Next page** or **Previous page** to browse. The list shows up to 50 records per page, newest first by creation time. Changing the status filter returns to the first page.

### Concurrency safety

`pick_due_webhook_deliveries(limit)` uses `FOR UPDATE SKIP LOCKED` plus a 60-second `next_retry_at` lease, so:

- two concurrent cron invocations never dispatch the same delivery
- a worker that crashes mid-dispatch automatically releases its rows after 60 s

### State machine

```
[INSERT after first dispatch]
  → success                                  (dispatch ok)
  → pending_retry                            (fail, retries remain)
  → permanently_failed                       (fail, no retries — only when max_attempts=1)

pending_retry --(worker, ok)-->         success
pending_retry --(worker, fail, <max)--> pending_retry [attempt_count++, exp backoff]
pending_retry --(worker, fail, >=max)--> permanently_failed [failed_permanently_at=now]
permanently_failed --(admin Replay)-->  pending_retry [attempt_count=0, next_retry_at=now]
pending_retry --(admin Cancel)-->       permanently_failed
pending_retry --(admin Force now)-->    pending_retry [next_retry_at=now]
failed, permanently_failed --(admin Archive)--> archived
```

## Admin actions per status

| Status               | Actions                                |
|----------------------|----------------------------------------|
| `success`            | Resend                                  |
| `pending_retry`      | Retry now, Cancel                       |
| `permanently_failed` | Replay, Archive                         |
| `failed` (legacy)    | Retry, Archive                          |
| `retried` / `archived` | view only                            |

`failed` and `retried` are pre-DLQ legacy statuses. New deliveries never land in `failed` — a failed first attempt now produces `pending_retry` with the retry already scheduled.

## REST API

Manual `/retry`, `/replay` and `/force-retry` operations require an admin panel session. API keys receive `403`, including keys with `webhooks:write`. `/cancel` and `/archive` continue to use `webhooks:write`.

Changing an endpoint URL records the change time and closes scheduled deliveries created before it. These deliveries cannot be retried (`409`), even if the previous URL is restored. The worker checks the destination again before sending. New deliveries created after the change remain eligible. `GET /api/v1/webhooks/logs` marks the older ones with `endpoint_url_changed: true`; the panel shows them as "Closed: URL changed" without Replay or Force retry and leaves them out of batch actions. Replay is available both in **View all DLQ** and in the endpoint's **Delivery Logs** window. Business events retain their original creation time when handed to the delivery queue.

| Method & Path | Effect |
|---------------|--------|
| `POST /retry` | Legacy. Claims and updates the same delivery row. Use only for old `failed` rows. |
| `POST /replay` | DLQ Replay. Only valid for `permanently_failed`; resets `attempt_count` to 0 and re-queues for immediate retry. |
| `POST /force-retry` | Pulls a `pending_retry` row forward to `next_retry_at = NOW()`. |
| `POST /cancel` | Flips a `pending_retry` row to `permanently_failed`. |
| `POST /archive` | Soft-archives a `failed` or `permanently_failed` row; any other status gets `409`. |

Listing logs supports filters `status=pending_retry|permanently_failed|all_failed` in addition to the existing `success|failed|archived|retried|all` values. `all_failed` is the union `failed + pending_retry + permanently_failed`.

## n8n templates

The ready-made workflows in the repository's `n8n/` folder accept a delivery only with your endpoint's signing secret and run each delivery once, so a retry or replay from Sellf does nothing there. If a step in n8n fails, open the failed run in n8n and click **Retry**; **Retry** sends a refused invoice request again. An invoice the service accepted without creating it, or with wrong buyer data, has to be issued in your accounting service. API keys go into n8n Header Auth credentials. To get these rules in a workflow you imported earlier, import the template again (n8n 1.64.0 or newer); `n8n/README.md` lists the settings to redo.

## Business events abandoned before delivery

Order, access, license and catalogue changes are first captured in a business event queue and
then handed to the delivery queue above. If the hand-off itself fails (for example a malformed
change that cannot be turned into a payload), the event waits 1, 5, 15, 30, 60, 120 and
240 minutes between attempts and is **abandoned after the 8th attempt** (about 8 hours). New
events are not held up by events waiting out their interval. Abandoned events are listed at
the top of `/dashboard/webhooks` and `/dashboard/webhooks/deliveries` with their last error and a
**Retry** button, which gives the event fresh attempts and queues it for the next worker run.
API: `GET /api/v1/webhooks/events?status=abandoned` (`webhooks:read`, no payload) and
`POST /api/v1/webhooks/events/{id}/retry` (admin panel session only; `409` unless the event is abandoned).

## Operator setup

The worker is exposed at `/api/cron?job=webhook-deliveries-retry`. Schedule it to fire every minute from any cron source you trust (PM2, system cron, an external scheduler) with the shared `CRON_SECRET` bearer token:

```cron
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$SELLF_URL/api/cron?job=webhook-deliveries-retry" > /dev/null
```

PM2 running the app does not schedule this job. Set `SELLF_URL` and `CRON_SECRET`
in the scheduler environment, and configure this job separately from
`affiliate-sync`. Check the scheduler's output for unsuccessful requests.

Sellf saves each delivery before sending its first attempt immediately, including
**Send test** requests. A test has one attempt and no automatic retries. The
scheduler handles failed or interrupted regular deliveries; it is not required
for their first attempt or for log rows to appear. Delivery history initially
shows all statuses; the failed filter includes scheduled retries and exhausted
deliveries.

### Queue driver selection

The queue lives behind a small interface so the storage backend can swap without touching `WebhookService` or the UI:

```
WEBHOOK_QUEUE_DRIVER=supabase   # default
WEBHOOK_QUEUE_DRIVER=sqs         # AWS SQS stub (throws NotImplemented)
```

A future SQS implementation would replace `pickDue` with `ReceiveMessage`, `markFailed` with `ChangeMessageVisibility`, and `markPermanentlyFailed` with `SendMessage` to a configured DLQ queue. `webhook_logs` would remain the audit log of attempts in either case.

## Stripe checkout expiration

Enable `checkout.session.expired` on the Stripe endpoint that delivers to
`/api/webhooks/stripe`, alongside the completion events. New endpoints created
from Sellf settings include it automatically. For an existing endpoint, add the
event in Stripe Dashboard → Workbench → Webhooks → your endpoint → Edit events.

When a buyer changes the cart on the on-site checkout (quantity, add-on,
discount code, amount), Sellf updates the open Checkout Session and its pending
transaction in place: same session ID, new line items, amount, metadata (also on
the PaymentIntent) and saved order lines, so `checkout.session.completed` arrives
for that one session. Every cart the session may carry stays stored until payment,
so a payment is accepted for the cart Stripe actually charged, even when the update
fails, times out or crosses the payment. Sellf replaces the session only when Stripe
cannot change it: another email, language or return address, an event (seats are
held for the ordered quantity), a payment already in progress, or a failed or
unclear update. A session of another Sellf installation on the same Stripe account
is never updated or expired. When a buyer
leaves checkout before confirming payment, or a session is replaced, Sellf expires
the previous Checkout Session and marks its pending transaction `abandoned`. Returning with the browser's Back button starts at the first step
without creating a session until the buyer continues. Confirmation redirects
keep the active session. Natural expiration does the same reconciliation via
this Stripe event. Completed transactions remain unchanged, and repeated events
are safe to process. Failed reconciliation returns HTTP 500 so Stripe can retry.

If the browser closes before a session-creation response arrives, it cannot send
a later close request, even when creation uses `keepalive`. Keep the expiration
event enabled to reconcile these attempts. While the page remains alive, queued
closure waits for creation to finish. Sellf also retains sessions whose
PaymentIntent is processing, awaiting capture or additional action, or succeeded.

## One Stripe account for several installations

Several Sellf installations (for example production, a test server and a local
copy) may use the same Stripe account or sandbox. Stripe then sends every
endpoint the events of every installation. Sellf tells them apart by a marker:
each Checkout Session, PaymentIntent, subscription and refund it creates carries
`metadata.sellf_instance`, a fixed identifier of the installation. It is not
the domain and holds no personal data.

After verifying the Stripe signature, `/api/webhooks/stripe`:

- always processes an event with its own marker;
- answers HTTP 200 and skips an event with any other marker (log:
  `foreign instance, skipped`), even when this database holds a copy of the
  order or subscription it refers to. Only the current marker and the markers
  listed in `SELLF_INSTANCE_ALIASES` (see below) count as its own;
- processes an event without a marker (created before this version, or by hand
  in Stripe) as before, except a one-time payment for a product this database
  does not know, or a pay-link payment for an attempt it never had: HTTP 200 and
  skipped (logs: `unmarked event for an unknown product, skipped`,
  `unmarked quick pay attempt unknown here, skipped`);
- for a refund or dispute it cannot match to a local payment, reads the marker of
  the underlying payment in Stripe: another installation's payment is
  acknowledged with 200.

Stripe disables an endpoint that keeps failing, so these skips answer 200 rather
than an error. A temporary error while processing your own event, or while
deciding whether the event is yours (for example the database is unavailable),
still answers 5xx, and Stripe retries it. This includes
`checkout.session.async_payment_succeeded`, the event that completes delayed
payment methods.

If your own paid event names a product that was deleted from this database,
nothing can be granted and retrying would never help. Sellf records the payment
(amount, Stripe payment id, buyer, product id) and shows it to the administrator
under **Payments** as a paid payment waiting for a decision (refund it in Stripe
or recreate the product and grant access manually), then answers 200. A product
that still exists but is inactive keeps the normal handling.

### Where the identifier comes from

By default the identifier is derived from the database (`telemetry_state`), so
it survives restarts and upgrades. Setting the environment variable
`SELLF_INSTANCE_ID` (8 to 64 characters: letters, digits, `_`, `-`) replaces that
source. A malformed value stops payments with an error rather than being guessed.

**A copy restored from a database dump has the same database identifier as its
source.** There are two cases, handled differently.

**A rehearsal copy** (a release rehearsal, a local copy of production) that can
reach the same Stripe account must be a separate installation:

1. Restore the dump.
2. Add `SELLF_INSTANCE_ID=<unique value, e.g. rehearsal-2026-11-15>` to the copy's
   `.env.local` (or the container environment). Do **not** set
   `SELLF_INSTANCE_ALIASES`.
3. Only then start the copy.

Such a copy does not fulfil the original's payments, not even for orders copied
from its database, and the original skips the copy's events. Without step 2 the
copy and the original would accept each other's events.

**Moving an installation** (new server or new database, same installation):

- If you move the whole database including the `telemetry_state` row (a normal
  dump and restore), there is nothing to do: the identifier stays the same.
- If the identifier changed (a new database without that row, or a new
  `SELLF_INSTANCE_ID`), put the previous marker in `SELLF_INSTANCE_ALIASES`. You
  can see it in Stripe, in the metadata of any payment of this installation
  (`sellf_instance`). The previous `SELLF_INSTANCE_ID` value or the previous
  `telemetry_state` id work too. Separate several values with commas. Open
  checkouts and renewals of existing subscriptions then keep working. A
  malformed value stops payments with an error.

Do not set `SELLF_INSTANCE_ID` on the original just to tell it apart from a copy:
it changes its identifier, and without an alias it would skip its own earlier
payments and renewals.

## Order and entitlement contracts

`purchase.completed` always includes `data.order.orderId` (the immutable Sellf payment UUID) and
`orderNumber`, for both Stripe and offline orders. Provider IDs stay in `sessionId` and
`paymentIntentId`; they are not substitutes for the UUID accepted by `GET /api/v1/payments/{id}`.
The detail endpoint includes the provider, order number, due date, transfer instructions,
order details, line items, coupon and invoice summary available on the payment list.

`purchase.completed` and `order.placed`, `order.cancelled`, `order.overdue`, `order.abandoned`
use `data.amountUnit = "minor"`. All declared monetary fields are minor units of their currency:
`order.amount/grossTotal/netTotal/taxTotal`, product/bump/component `price/net/tax/gross`, and
`lines[].unit_price/total_price/discounted_total/net_amount/tax_amount/gross_amount`.
A configured unit price remains a unit price; tax snapshots and order totals include quantity.
For PLN/USD the multiplier is 100; JPY has no fractional unit. `quantity` and VAT percentages are not money.
These webhook units differ from the stored line-price fields returned by the v1 payment API.

Every order carries `taxSnapshotStatus`: `none`, `captured`, `partial`, `unavailable` or `local`.
Unknown net/tax values are explicitly `null`, never invented zeroes. `grossTotal` is the saved
payment amount. Product/line `vatRate` is a percentage or `null`; `unavailable` does not mean VAT-exempt.

Transfer `order.*` events include `access.policy` (`on_placement` or `after_payment`) and
`access.grants[]`: `productId`, `status`, `grantedAt`, `expiresAt`. A grant may be `granted`,
`pending_confirmation`, `pending_payment`, `expired`, or `revoked`. Dates are read from saved access;
for a pending grant they are not assigned yet. A `null` expiry on a granted entitlement means unlimited access.

| Event | Consumer decision and identifiers |
|---|---|
| `order.abandoned` | A pending checkout ended without payment: internal order/provider IDs, old/new status, customer, amount and VAT. `customer.email` is `null` when the buyer has not provided an address. |
| `seats.held` | Seats reserved: reservation, order, product, session/tier, session date and quantity. |
| `seats.confirmed` | Seats confirmed: same identifiers with the actual previous/new reservation status. |
| `seats.released` | Seats released: same identifiers and reason (`order_abandoned`, `order_cancelled`, `payment_refunded`, `hold_expired`, or `reservation_released`). |
| `access.granted` | Entitlement created, including free grants, purchases and guest claims. |
| `access.updated` | Saved entitlement dates or source changed, including administrative extensions. |
| `access.revoked` | Entitlement record removed; includes the effective revocation time and `revocationReason`. |
| `access.expired` | Saved expiry passed; one notification per grant/expiry, including after renewal. |

### Unpaid transfer orders: lifecycle

Every transfer `order.*` event additionally carries in `data.order`: `status`, `payUrl` (signed link to the order
page: status, transfer details and an "I have sent the transfer" button, valid until `payUrlExpiresAt`),
`reservation` (`timed` — time-limited hold, `invoice` — invoice issued, awaiting payment without expiry (an event seat with an automatic invoice is `timed` until the payment term), `none`),
`reminderAt`, `releaseAt`, `invoiceHoldAt`, `transferDeclaredAt`, `transferDeclaredNote`, `cancelReason`,
`cancelReasonText`, `reopenedAt`; `data.customer.locale` is the buyer language (`pl`/`en`). Integrators use these fields to issue
their own proforma, invoice or mail (n8n, Listmonk). Each event is delivered once per order.

| Event | When | What the receiver can do |
|---|---|---|
| `order.placed` | A transfer order is placed. | Confirmation with `payUrl`; `releaseAt` is the event reservation deadline. |
| `order.payment_reminder` | `reminderAt` (default 24 h) passed without payment or invoice. | Reminder "pay by `releaseAt`" with the link. |
| `order.transfer_declared` | The buyer clicked "I have sent the transfer" (once). | Check the bank statement; `releaseAt` is already extended (default 72 h). A declaration at or after the reservation deadline does not extend it: `releaseAt` stays at the deadline (`releaseAt <= transferDeclaredAt`) and the order is cancelled on time. If the order was already cancelled when the event is sent (the cron ran in between, or the event was delivered by recovery), `releaseAt` is `null` and lateness cannot be read from the payload — treat a declaration on a cancelled order as late. |
| `order.invoice_issued` | An invoice was issued for the unpaid order (in Sellf or via `POST /api/v1/payments/:id/invoice-issued`). | Status "invoice issued, awaiting payment". An event seat with an automatic invoice: `reservation = timed`, `releaseAt` = the payment term. Otherwise `reservation = invoice`, `releaseAt = null`, no expiry. |
| `order.cancelled` | Cancellation: `cancelReason = payment_window_expired` (automatic after `releaseAt`) or `admin` with the administrator's text in `cancelReasonText`. `reservation = none`, `reminderAt`/`releaseAt` are `null`. `customer.userId` matches `seats.released`. | Tell the buyer, correct the invoice; `lateTransferPolicy = admin_decision`: the buyer can no longer pay the order (`payUrl` shows it as cancelled), only an administrator can accept a late transfer. |
| `order.overdue` | The due date of an order without a timed hold passed. | Dunning. |
| `order.reopened` | An administrator accepted a transfer that arrived after cancellation (order price, even over the seat limit). | Match the payment: `previousStatus = cancelled`; `purchase.completed` follows. |
| `order.participants_updated` | The buyer added the participant list after payment (product option "add participants later"). Sent once per order. | `orderDetails.participants.people` holds the full list (`first_name`, `last_name`, `email`), `orderDetails.quantity.value` the count; `purchase.completed` carried an empty list. |

The timed reservation applies to events and is configured by the seller (Settings → Payments → Bank transfer).
Regular products never expire. Schedule `/api/cron?job=transfer-reservations` every 5 minutes.

Access events carry `customer`, `product`, `access.id`, `grantedAt`, `expiresAt`,
`statusBefore/statusAfter`, `reason` and `actor` (`user`, `api_key`, or `system`; system ID is null).
`access.granted` and `access.updated` also carry `grantSource`: how the access was obtained, recorded
once when it was granted (`purchase`, `bundle`, `bank_transfer`, `subscription`, `free`, `manual`, or
`unknown` for grants older than this field). Prefer `grantSource` over `reason`: `reason` is kept unchanged
for existing integrations, but can be inferred (for example `free_product` from the price), so a paid
product claimed with a 100% coupon has `grantSource: "free"`.
`grantedAt` is the first grant of this access record: a renewal, repeat purchase or administrative change keeps it
(before 2026.12.2 `access.updated` reported the time of the last re-grant). `access.updated` also carries
`access.updatedAt`, the time of the change (`null` in the other access events). The root
`accessGrantedAt/accessExpiresAt` aliases contain the same dates.
`access.granted` and `access.updated` also carry `accessEndsAt`: the saved expiry, or for a
subscription the end of the current paid period (null for unlimited access). A subscription
sends `access.updated` (`reason: "subscription_renewed"`) **once per renewed period**; repeated
Stripe events for the same period do not produce further updates. When a refund or transfer cancellation changes retained access, one `access.updated` contains its final deadline and remaining subscription/transfer binding; there is no intermediate detachment event.
Such an `access.updated` names the order that caused it in `sourceOrder` (also when other orders keep the access)
and has `reason: "payment_refunded"` with `revocationReason: "refund"` for a refund, or `reason: "order_cancelled"`
(or the cancellation's own reason, e.g. `payment_window_expired`) for a transfer cancellation. An `access.updated`
that shortens access because of a dispute has `reason: "stripe_dispute"` and `revocationReason: "dispute"`.
`access.revoked` and `access.expired` (and the `access.updated` above that a refund or dispute shortens; a transfer cancellation's has none) carry `revocationReason`: `refund`, `dispute`, `manual`,
`subscription_cancelled` or `expired` (a subscription that ended unpaid, or a natural expiry).
`reason` keeps its original meaning (where the access came from: `purchase`, `subscription`, …).
`sourceOrders` contains the related orders that were paid (completed, partially refunded, refunded or
disputed), newest first; abandoned and unpaid checkouts are not listed. `sourceOrder` is populated only
when there is one unambiguous order; the buyer language then comes from it, and otherwise from the
newest order in `sourceOrders`. For a bundle component the related orders are those that granted
that component (each order keeps its own component list), so after a refund `access.revoked` names
the refunded order and `revocationReason: "refund"` even when the bundle's composition changed later.
The same applies to a bundle bought as an order bump: a component added to that bundle after the
purchase does not name the order.
Manual or unlinked grants may have no order. `occurredAt` records the change,
while the envelope timestamp records delivery preparation. Consumers should use the explicit
state and dates, not infer access from payment status or from the time a webhook arrives.

With paid renewal enabled on the product, a full refund of the current period can leave an earlier, expired period.
Sellf then keeps the access record: you get `access.updated` with `reason: "payment_refunded"` and
`access.statusAfter: "expired"`, and neither `access.revoked` nor `access.expired`. An integration that removes
buyers should act on `statusAfter`, not only on `access.revoked`.

Changes are captured transactionally and delivered through the signed queue with stable keys.
A retry retains its delivery ID. Deduplicate that ID at the receiver. Long-running production
servers process changes and expiries every 30 seconds; builds and test fixtures do not start
background processing. Serverless deployments must schedule the authenticated
`/api/cron?job=business-events` endpoint. The existing `access-expired` job uses the same producer.
Keep the existing webhook-delivery retry job configured for transient HTTP failures.

Delivery order across workers or retries is not guaranteed. Apply access state by `occurredAt` per grant, ignoring an older transition that arrives later.

The `{{order_id}}` substitution prefers the internal UUID when available; provider references and existing delivery keys are unchanged.

### Free-checkout custom answers

Free checkout uses the same product-defined field validation as paid checkout. Before sending
a signup link, validated answers are stored in a private request context. The link carries
an opaque UUID, not the domain or other answers. Confirmation binds that context to the
verified buyer and product. Pending grants from another sign-in consult the same store;
they do not depend on editable user metadata or put the answer data into the authentication JWT.

The grant saves `custom_field_values`, and `access.*` and `lead.captured` expose the normalized
snapshot as `customFieldValues`. License issuance receives that snapshot, including
`_sellf_license_domain`. Repeated confirmation retains the same free order key
`free_<userId>_<productId>` and existing issued token. Pending contexts have a 30-day lifetime;
claimed contexts are cleaned after one day, while the grant snapshot remains available.

Manual issuance uses the product's domain definition too: a required domain field must be
filled, an optional one can be omitted, and a product without that field issues a token
without `claims.domain`. Missing required values return HTTP 400 before signing.

## Invoice, partner, refund-request and catalogue events

These events are captured transactionally with the change, like access events, and delivered through
the same signed queue. Each carries `actor`, `occurredAt` and (except payouts) `product`. Monetary
fields are minor units (`amountUnit = "minor"`). A redelivered queue entry keeps its delivery key, so
the receiver gets it once; still deduplicate by envelope `id`.

| Event | When | Fields for the receiver's decision |
|---|---|---|
| `invoicing.issued` | The invoicing provider (Fakturownia) issued the sales invoice. | `invoice.id/number/providerInvoiceId/viewUrl/attempt/paymentSynced`, `order` (ID, number, amount, currency), `customer`. |
| `invoicing.failed` | An issue attempt failed. Sent once per attempt. | `invoice.attempt`, `invoice.error` (provider message), `invoice.willRetry` (`false` after the 5th attempt). |
| `invoicing.corrected` | An issued invoice was marked as corrected. | `invoice.number`, `statusBefore/statusAfter`, `order`. |
| `commission.accrued` | A partner (coupon) or a co-creator (fixed share of a product) earned a commission on a paid order. | `partner` (memberId, code, displayName, status), `commission.kind` (`referral` = partner via coupon, `cocreator` = co-creator share), `commission.amount/currency/baseAmount/eligibleAt/paidAt/livemode`, `order`. One purchase can send both kinds; they add up. |
| `commission.reversed` | A refund reversed (part of) a commission. | `commission.amount` is negative; same identifiers. |
| `payout.reserved` | The owner approved commissions into a payout (reservation). | `payout.id/amount/currency/cutoff/payeeReference/commissionIds`, `partner`. `product` is `null`. |
| `payout.paid` | The payout was marked as paid. | `payout.bankReference/invoiceReference/bankAmount/paidAt`. |
| `payout.cancelled` | A reserved payout was cancelled; commissions return to the balance. | `payout.statusBefore = "reserved"`. |
| `refund.requested` | A buyer filed a refund request. | `refundRequest.id/requestedAmount/currency/reason`, `order`, `customer`. |
| `refund.request_approved` / `refund.request_rejected` / `refund.request_cancelled` | The request was decided or withdrawn. | `refundRequest.statusBefore/statusAfter/adminResponse/processedAt`. The money movement itself is `refund.issued`. |
| `product.published` / `product.unpublished` | `is_active` changed, or an active product was created/deleted. | `product` (id, slug, isActive, availableFrom/Until, productType), `availability.before/after`, `deleted`. |
| `product.price_changed` | Price, sale price, sale end, recurring price or currency changed. | `price.before/after` with `price`, `salePrice`, `salePriceUntil`, `recurringPrice`, `currency` in minor units. |
| `product.sold_out` | Held (unexpired) plus confirmed seats reached an event session's capacity. | `session.id/label/startsAt/capacity/taken/remaining`, the `reservation` that filled it. Seats freed later are reported by `seats.released`. |

`actor` is the authenticated admin (`user`) or API key (`api_key`) for changes made through the admin panel or the v1 API, and `system` for automatic changes (sync, scheduled jobs, buyer actions report `user`). The refund request returned to `pending` after the failed Stripe refund it approved is announced again as `refund.requested` with `statusBefore = "approved"`. Upgrading to 2026.12.0 cancels approvals recorded before the order was paid (`refund.request_cancelled`, actor `system`); the buyer can then file the request again once the order is paid, announced as `refund.requested` with `statusBefore = "cancelled"`. No refund request event is sent for an unpaid order: such a request is refused.

When Sellf charged the buyer in their own currency (price converted from your shop currency), `commission.*` reports
the commission in your shop currency, while the `order` block keeps the charged currency. `commission.baseAmount` is the
line net converted at the rate saved with the order, not a net from `order`. Example: a 22,99 € purchase with a 20 zł rule
sends `commission.amount = 2000`, `commission.currency = "PLN"`, `commission.baseAmount = 8133` (81,33 zł net) and
`order.amount = 2299`, `order.currency = "EUR"`.

A partner commission becomes payable when `eligibleAt` passes; Sellf does not send a separate event
for that moment, the approval point is `payout.reserved`. Publication windows (`availableFrom/Until`)
are reported in the payload but their passage in time does not produce an event.

## History import: `import.completed`

A history import (orders, customers and access moved from another shop through the API) sends no
webhook for what it imports: no `purchase.completed`, `access.granted` or order event. When the seller
completes the batch (`POST /api/v1/imports/{id}/complete`), Sellf sends **one** `import.completed` for
it, to endpoints subscribed to that event. Completing again sends nothing. Reverting the batch later
sends no event and does not withdraw this one. One exception to the quiet import: an account the
import creates for an e-mail that earlier bought in Sellf as a guest claims that purchase, as at any
sign-up, which sends `access.granted` for that earlier purchase. The whole procedure: [Importing sales history](/import-history/).

| Field | Meaning |
|---|---|
| `import.id`, `sourceSystem`, `label` | The batch and the previous shop it came from. |
| `import.counts.{customer,order,access}` | Item outcomes (`created`, `unchanged`, `conflict`, `invalid`), each item once. |
| `import.unidentified` | Invalid items without a usable kind. |
| `import.totals[]` | Imported orders per currency: `orders`, `amount` and `refunded` in minor units. |
| `import.placedFrom`, `import.placedTo` | Source date range of the imported orders (`null` without orders). |
| `actor` | The admin who completed it (an API key acts for its admin). `product` is `null`. |

```json
{
  "amountUnit": "minor",
  "actor": { "type": "user", "id": "6f1c…" },
  "occurredAt": "2026-12-17T09:41:12Z",
  "product": null,
  "import": {
    "id": "3a7e…",
    "sourceSystem": "woocommerce",
    "label": "Woo orders 2024–2026",
    "status": "completed",
    "createdAt": "2026-12-17T09:02:44Z",
    "completedAt": "2026-12-17T09:41:12Z",
    "counts": {
      "customer": { "created": 120, "unchanged": 3, "conflict": 0, "invalid": 0 },
      "order": { "created": 310, "unchanged": 0, "conflict": 1, "invalid": 2 },
      "access": { "created": 40, "unchanged": 0, "conflict": 0, "invalid": 0 }
    },
    "unidentified": 0,
    "totals": [{ "currency": "PLN", "orders": 310, "amount": 6169000, "refunded": 39800 }],
    "placedFrom": "2024-01-05T08:00:00Z",
    "placedTo": "2026-12-14T19:30:00Z"
  }
}
```

## PlayerStack leads

[Email-confirmed lead forms and marketing consent](/playerstack-leads/).


### Buyer notification data

See [Buyer emails](/buyer-emails/). All amounts below use minor currency units.

| Event | Data for the mail sender |
| --- | --- |
| `order.placed`, `order.payment_reminder` | `customer.email/locale`, `order.transfer` (holder, account, bank, title), `order.amount/currency`, `order.paymentDeadline`, `order.payUrl`, reservation and release dates, line items. |
| `order.cancelled` | Same order identity, `order.cancelReason` and `order.cancelReasonText`. |
| `purchase.completed` | Customer, products, amount, order identity, `order.settledVia`; confirms received payment for both Stripe and bank transfers. `customer.locale` and `buyerMail.event_date/event_online_url` carry the same entitled event details used by Supabase mail (online URL omitted without access). |
| `order.participants_needed` | Customer email/locale, product id/name/slug, order id/number/amount/currency/status, `orderDetails`, `reminder.stage` (1: after 24h; 2: two days before event), `reminder.participantsUrl` (personal link). Stable delivery identity per order and stage. No extra paid-event gate; normal webhook registration rules apply. |
| `license.issued` | `licenseKey` plus customer, product, tier, expiry and order identity. Pro-gated as before. |

The participant link and license key are delivery credentials. Send them only to the intended buyer, validate the webhook signature, and exclude them from application logs. The persistent queue encrypts license-issuance and participant-notice bodies for retries with the instance APP_ENCRYPTION_KEY; webhook log views contain the encrypted representation.

### Buyer language and confirmed leads

`data.customer.locale` is always present (`pl` or `en`) in `purchase.completed`, `license.issued`, `order.placed`, `order.payment_reminder`, `order.cancelled`, `order.participants_needed`, `refund.issued`, `lead.captured`, `waitlist.signup`, `access.expired`, and subscription events that carry a customer. The language is taken from that order, transaction, subscription or lead, rather than another purchase by the same email address. An `access.*` event of a grant without an order (manual or API) uses the language its license was issued in, so it matches that grant's `license.*` events, else the buyer's latest order or account language (since 2026.12.2). Older records without a saved language use the shop default: `shop_config.custom_settings.default_locale` (`pl` or `en`, configurable through the shop configuration API). If unset, the application default applies. Waitlist requests accept an optional `locale` with the same values. Retry deliveries keep their original language. Endpoint field selection can intentionally omit customer fields. A confirmed product lead emits one `lead.captured` containing the lead ID, source, consent snapshot and confirmation dates together with the product details, access dates, custom answers and license when issued. Confirming the same lead again retains its delivery key. List-only signups retain the lead and consent fields without product access.

## Product creation, changes and deletion

From 2026.12.0, existing subscriptions to `product.created`, `product.updated` and
`product.deleted` start receiving events automatically. No reconfiguration is required.
Events are captured in the product's database transaction, covering dashboard, API v1,
MCP, import and duplication. A failed or rolled-back write produces no event.

| Event | When it fires | Snapshot |
|---|---|---|
| `product.created` | Product row inserted, including an inactive draft. | Inserted public fields; revision 1. |
| `product.updated` | At least one field in the public snapshot changes. | Saved public fields; sorted `changedFields` names use the snapshot's camelCase keys. |
| `product.deleted` | Product row deleted. | Public fields immediately before deletion; next revision. |

One multi-field product-row save produces one lifecycle event. Saving unchanged values,
changing only protected content, processor IDs or timestamps produces none. The existing
`product.published`, `product.unpublished` and `product.price_changed` events remain separate;
subscribing to both families intentionally delivers both kinds of notification.

All product kinds share this contract: one-time, subscriptions, bundles, events, free
and pay-what-you-want. `productType` is `one_time` or `subscription`; `isBundle`, `eventMode`
and `allowCustomPrice` distinguish capabilities. A zero `price` represents a free product.
This is the product-row snapshot; editing category/tag links, bundle components, event
sessions or storefront offers alone does not change this snapshot.

`data.eventId` identifies the committed event across endpoints; the envelope `id` identifies
a delivery. `data.revision` increases per public product mutation, including deletion.
Existing products start at revision 0 on upgrade without retrospective events. Use
`eventId` to deduplicate and revision to order updates: delivery is at least once and may
arrive out of order. Retry uses the saved snapshot, even after the product changes or is
removed. Selected-product routing is saved with the event and remains valid after deletion;
endpoints must still be active and subscribed when dispatched. `occurredAt` is the database
change time; envelope `timestamp` is the handoff time. `schemaVersion` is currently 1.
`operation` is `insert`, `update` or `delete`; `changedFields` is empty for creation/deletion.

Public snapshot fields: `id`, `name`, `slug`, `description`, `longDescription`, `icon`,
`imageUrl`, `thumbnailUrl`, `previewVideoUrl`, `features`, `marketingFields`, `price`,
`salePrice`, `salePriceUntil`, `recurringPrice`, `currency`, `productType`, `isBundle`,
`eventMode`, `isActive`, `isListed`, `isFeatured`, `archivedAt`, `availableFrom`, `availableUntil`,
`allowCustomPrice`, `customPriceMin`, `billingInterval`, `billingIntervalCount`, `trialDays`,
`priceIncludesVat`, `vatRate`, `vatExempt`, `isRefundable`, `refundPeriodDays`,
`autoGrantDurationDays`, `allowRepeatPurchase`, `enableWaitlist`, `saleQuantityLimit`,
`issueLicenseOnPurchase`, `licenseDurationDays`. Nullable fields remain null. Monetary
fields (`price`, `salePrice`, `recurringPrice`, `customPriceMin`) use minor currency units,
including supported zero-decimal currencies; VAT rates are percentages.
Protected content configuration, license keys, processor keys and customer data are excluded.

Example `product.updated` delivery (public snapshot shortened for readability):

```json
{
  "event": "product.updated",
  "id": "00000000-0000-4000-8000-000000000201",
  "timestamp": "2026-11-11T10:00:01Z",
  "data": {
    "schemaVersion": 1,
    "eventId": "00000000-0000-4000-8000-000000000101",
    "revision": 2,
    "operation": "update",
    "amountUnit": "minor",
    "occurredAt": "2026-11-11T10:00:00Z",
    "actor": {
      "type": "system",
      "id": null
    },
    "changedFields": [
      "name",
      "price"
    ],
    "product": {
      "id": "00000000-0000-4000-8000-000000000001",
      "name": "Advanced course",
      "slug": "course",
      "price": 2135,
      "salePrice": null,
      "salePriceUntil": null,
      "recurringPrice": null,
      "currency": "PLN",
      "productType": "one_time",
      "isBundle": false,
      "eventMode": false,
      "isActive": true,
      "isListed": true,
      "allowCustomPrice": false
    }
  }
}
```

`product.created` uses the same shape with `operation: "insert"`, `revision: 1`, `changedFields: []`.
`product.deleted` uses `operation: "delete"`, the next revision and `changedFields: []`; `product` is the last saved public state.

**Archive.** Deleting a product that has orders, licenses or buyer access moves it to the archive instead
(see [API: deleting products](/api/#deleting-products-and-the-archive)). Archiving sends `product.updated` with
`archivedAt` set, `isActive: false` and `archivedAt` in `changedFields` (an active product also sends `product.unpublished`);
restoring sends `product.updated` with `archivedAt: null`. A permanent delete from the archive sends exactly one
`product.deleted`. Archiving does not end buyer access (no `access.*` events); a permanent delete removes access.
Orders, invoices, licenses and ended subscriptions stay: later events about them (for example `refund.issued`) carry
`product.id: null` and the product name from the time of purchase.
The dashboard event picker describes all three; **Test endpoint** previews a complete example for each.

Creating or updating an endpoint with a missing or deleted product in `product_ids` returns HTTP **400**, `VALIDATION_ERROR`, with `error.details.product_ids`. Correct the selected products and retry. Updates save endpoint fields and product scope together; an invalid update keeps the previous settings, including when a selected product is deleted during the update.

When you edit a webhook in the panel, its product scope is sent only if you changed it. Without per-product scoping in your plan, an edited webhook keeps the products it was limited to.

In delivery logs, Tab to the event-name button and press Enter or Space to expand or collapse the payload and response. The button exposes its expanded state and keeps keyboard focus.

### Webhook form validation and delivery log data

The form requires at least one event and allows up to 500 characters in the description. Invalid values show a message beside the affected fields.

Custom header names must be [HTTP tokens](https://www.rfc-editor.org/rfc/rfc9110.html#section-5.6.2) (no spaces, colons or non-ASCII characters); values must fit one HTTP header line. Transport headers (`Host`, `Content-Type`, `Content-Length`, `Content-Encoding`, `Connection`, `Transfer-Encoding`, `TE`, `Trailer`, `Upgrade`, `Expect`) and `X-Sellf-*` are reserved, regardless of case. Both the dashboard and API v1 reject invalid entries before saving. `Authorization` and headers such as `X-Tenant` are supported; values remain write-only. Put credentials there: an endpoint URL with a user name or password (`https://user:pass@…`) is refused on save with **400** `INVALID_INPUT` and `error.details.url_reason: ["credentials_in_url"]` (endpoints saved earlier keep receiving events), and spaces around the URL are removed.

The endpoint log drawer and delivery dashboard show readable event data through `GET /api/v1/webhooks/logs`. License keys, buyer tokens, payment and participant links, online event links (`event_online_url`) and invoice links (`viewUrl`, `hostedInvoiceUrl`, `invoicePdfUrl`) are encrypted and replaced with `[REDACTED]`, including in older logs. The same applies to an extra field whose template reaches for one of them, such as `{{order.payUrl}}`. A stored payload that cannot be decoded appears as `null`. Session access requires an administrator. API keys require `webhooks:read`; `payload` and `response_body` are `null` unless the key also has `users:read` or `payments:read`. Redaction applies to the log view. Signed deliveries use the endpoint’s configured payload.

When saving custom headers, provide at most 20 headers: names up to 64 characters and values up to 2048 characters. Names must be unique regardless of case (`Authorization` and `authorization` are duplicates). The dashboard shows an error beside the header fields; API v1 POST/PATCH returns `INVALID_INPUT` with a `custom_headers` detail. These limits apply only when writing new header values. Previously saved configurations continue to be used for deliveries; editing other fields without sending `custom_headers` preserves them without revalidation.

### Endpoint address checks and test sends

Each delivery attempt has 5 seconds, including the check of the address (DNS). An address that resolves to a private or unusable name is refused; a panel administrator sees why, an API key gets one shared reason, “Hostname could not be resolved to a public address”. Internal IP addresses appear only in the server log.

The test dialog opens with `test.event` selected each time, so sending a sample purchase requires an explicit selection.

**Send test** applies payload customization (fields and custom headers) under the same license rule as real deliveries; without that license the test sends the plain event.

## Failed subscription payments

`invoice.payment_failed` is sent for every attempt: the delivery identity is the invoice, `attemptCount` and the
subscription status, so a Stripe redelivery of the same attempt is sent once. Access in Sellf ends according to the
product's `payment_grace_days`.

## When a subscription is announced

`subscription.created` means the subscription works: it is sent once, when it first is `active` or `trialing` (at once for a trial, after the first payment otherwise). A later recovery from `past_due` sends `subscription.updated` only.

A guest who opens a subscription checkout and never pays gets no account in your shop, and you get no subscription events for it.

## Address changes, limits and product scope

- **Custom headers belong to the address.** A `PATCH` that changes `url` (also only the path) of a webhook with stored headers must send `custom_headers` again, or `custom_headers: null` to remove them (no Pro license needed to remove). Otherwise it returns `400 INVALID_INPUT` with `details.custom_headers: ["required_on_url_change"]`.
- A shop holds at most 50 webhooks; the next one is refused with `409`.
- A webhook limited to selected products receives events of those products only. Events without a product go to webhooks for all products. Shop-wide events (`payout.reserved`, `payout.paid`, `payout.cancelled`, `import.completed`) reach every subscribed webhook.
- Only `failed` and `permanently_failed` deliveries can be archived.

## Waitlist signups and unconfirmed addresses

`waitlist.signup` is sent on every signup. `data.customer.emailConfirmed` is `true` only when a signed-in buyer saves the address of their own account. Anyone can type any address, so let your automation decide: when `emailConfirmed` is `false`, first send a confirmation request (double opt-in) and add the address to your mailing list only after the click; when it is `true`, add it directly. In n8n or Make this is one condition on `data.customer.emailConfirmed` after the webhook trigger. Deduplicate repeated signups there too.

`order.deliveryConsent` in `purchase.completed` holds the buyer's consent to immediate delivery: `{ "required": false }`, or `{ "required": true, "acceptedAt", "locale", "items": [{ "text", "version", "productIds", "productNames" }] }`; `null` when there is no record.
