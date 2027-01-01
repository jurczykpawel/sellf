# Order placement primitives

`place_order(jsonb,jsonb)` stores a version-1 pricing snapshot and its lines atomically;
only service_role can call it. Stripe orders start pending; bank transfers start
awaiting_payment with local tax snapshots and redeem a reserved coupon immediately.
`cancel_unpaid_order(uuid,text)` cancels unpaid transfers, returns the coupon once,
and records the reason through `log_admin_action`. Every one-time Stripe checkout prices and places its order through one service,
`lib/orders/checkout-order.ts` (Q, 2026.12.6): the product page (`elements` for direct, `embedded_page` for managed) and the embedded
checkout (`ui_mode: 'embedded_page'`) build the same lines (`priceCheckoutOrder`), create the session and save the
pending order with its pricing snapshot (`placeOrder`) before any client secret leaves; a failed save expires the
session. Entry-only checks stay in the routes (captcha, CORS and allowed domains; W219, profile, buyer data).
Embedded sessions opened before Q have no pending row and still complete through the legacy branch. List prices remain in `total_price`; `discounted_total` stores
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
**Second event for one payment.** `checkout.session.completed`, `payment_intent.succeeded` and the
confirmation page arrive almost together. `claim_order_fulfillment` lets one attempt deliver; the others
get `55P03` and `fulfillPaidOrder` rereads the order every 250 ms for up to 8 s (`CLAIM_WAIT_MS`):
- the owner closed the order → return without further effects (webhook 200, the page shows the result);
- the owner failed and released the claim → the waiting attempt claims the order and finishes it;
- still claimed after 8 s → error: the webhook answers 500 and Stripe redelivers, the page shows `received`
  and refreshes every three seconds.
Stripe Checkout holds the buyer's redirect for up to 10 s until `checkout.session.completed` is answered;
8 s leaves time for the steps before the wait. Any other claim error fails at once.
Subscription checkout keeps buyer metadata on Stripe when no pending payment row
exists; one-time checkout still requires its pending row. Every subscription, also "pay what you
want", opens a `mode: subscription` Checkout Session (`lib/stripe/subscription-checkout.ts`): a fixed price uses the
stored Stripe Price, a chosen amount an inline `price_data` on the product's one Stripe Product
(`ensureStripeProduct`), which the webhook binds by. A guest needs no address to open it. "Pay what you want" has no
trial, and coupons, add-ons and currency choice stay off for subscriptions. Invoice
completion fills missing order buyer details from the subscription's Checkout
Session or PaymentIntent. A failed Stripe lookup or metadata mirror remains optional.
A transient failure of `set_payment_order_buyer` leaves fulfillment pending for redelivery,
including for `invoice.paid`. Missing buyer data leaves fulfillment unblocked. After a length
limit splits an emoji, `sanitizeMetadataField` replaces the incomplete character with U+FFFD.
Log SQLSTATE classes 22, 23 and 54, P0001 and PGRST1xx and continue fulfillment. Retry other
storage errors, including missing permissions or functions and failures without a code.
An existing buyer always wins.
Only buyer fields are mirrored to subscription metadata for later invoices.

Converted orders (currency model, 2026.12.6): `p_order.fx` carries seven fields (`base_currency`, `base_amount` in base
minor units, `fx_rate`, `fx_rate_mid`, `fx_margin_bps`, `fx_source`, `fx_rate_at`); `_order_fx` validates them (rate = mid
plus margin) and the order is refused unless it is a Stripe order, `shop_config.foreign_sales_mode = 'convert'`, the order
currency is the shop currency or an enabled `sales_currencies` row, and the product is not an event (sessions sell in the
product currency). Each line then needs `base_discounted_total` (major units of the product currency) and the base
amounts must agree with the charge within one base minor unit; without `fx` they must be absent and nothing changes.
`begin_pending_order_update` keeps the rate frozen (another rate means a new session) and moves `base_amount` with the cart
version. `_reserve_coupon(..., base_currency_param)` accepts an amount coupon in the base currency on a converted order.
Settings are written only by the RPC `admin_update_foreign_sales_settings(jsonb)` (admin, one `audit_log` entry).

After payment: the trigger `payment_base_amount_paid` rewrites `base_amount` from the charged amount and the frozen
rate when the order turns `completed` (Stripe Tax may have added VAT), once, for webhook, redelivery and
`verify-payment` alike. Revenue RPCs count converted orders in `base_currency` through `report_kept` / `report_returned`
(SQL) — the same cumulative rounding as `baseShare` in `lib/fx/base.ts`. `exchangeFields` feeds webhooks, API v1 and
the panel (`PaymentExchangeSection`). Tests: `orders/after-payment-currency.integration.test.ts`,
`converted-order-panel.spec.ts`.

Market rates must be less than 144 hours old and at most five minutes in the future. Keep
`lib/fx/rates.ts` and `_place_order_without_event` in sync. Fixed rates do not expire. Requests
for the same provider and base currency share one fetch (three-second timeout, 60-second
backoff on failure). Saving the settings invalidates both caches for `shop-config`.

### Prices on an open checkout

Only the current cart uses the order returned by `create-payment-intent`. In either currency, including the Managed
Payments step, the summary and Pay use the saved amounts. A changed price is announced before payment. The main
line's list amount divided by quantity replaces an outdated unit price and removes the previous promotion and counter.
Converted orders also return `baseUnitPrice` so the product currency equivalent follows the same change.
For transfers the form sends `shownUnitPrice`. A changed non-event price returns 409 and the new price before placement.

### Stripe Tax on the product page

In direct `stripe_tax` checkout, `CustomPaymentForm` serializes billing updates for the current
session, cart and buyer. On VAT field blur, the bound, separately rate-limited
`update-payment-metadata?taxPreview=1` validates the buyer number without writing the order
or taking a hold. Pay repeats the server decision with the full validated buyer. Both paths use
`prepareBuyerTaxIdentity`. `checkViesVat` keeps the last definite answer per number in memory for
24 h and returns it while VIES is silent, so the previewed and the charged tax agree. Store the VIES result with the one-time buyer even when Stripe receives
no tax ID. Never use a recipient or a previous order as the tax identity.

One-time Elements sessions enable tax ID collection and pass `customer_email` when known.
They need no Customer. Use the approved number in `updateTaxIdInfo` and clear any previous
number on a personal purchase or a negative decision. Elements subscriptions enable tax ID
collection for automatic tax even when the shop's embedded checkout has it turned off. With
a Customer, update the address automatically for automatic tax and update the
name only when collecting tax IDs. Apply the checked identity on Pay. The public
embed route accepts one-time products only.

Each Stripe billing update has 15 seconds to respond. A timeout releases the
preview queue and Pay retries before confirmation. Only `invalidTaxId` triggers
a second update with `null`. After Stripe accepts the removal, the next save
uses `omitTaxId` to decline the number for that quote. The server still checks
the invoice number and saves `buyer.stripe_tax_id_used` with it.

In `stripe_tax` mode the tax country has one source. A checkout that asks for it
(standard checkout, or a profile company) uses the buyer's choice. A profile
without a buyer module or with a person buyer asks nothing: the server takes
`profiles.country` of the signed-in buyer through `taxCountry` (two-letter code,
otherwise PL; a guest is PL) and ignores any country in the request. The browser
prices Elements with the same `taxCountry` of the account.

For automatic tax on the product page, `taxMismatch` compares the paid Elements
session (`elements` or `custom` depending on webhook API version) with the server
decision. Compare countries only when both are known and VAT numbers only with
`tax_id_collection.enabled`. Keep access and the paid total unchanged.

- One-time verification and Stripe events pass the session to `deliverClaimedOrder`.
  A profile without a buyer module saves the server's tax country as
  `order_details.stripe_tax_country` before confirmation; a person buyer keeps it
  in `buyer.country`, which wins over the saved `stripe_tax_country`. Use it when Stripe
  fills missing buyer details, leaving the invoice address untouched.
- Subscriptions save `stripe_tax_id_used` as a string alongside the country and
  VAT number in Checkout Session metadata. On `subscription_create`,
  `handleInvoicePaid` uses that session alone for comparison and inserts
  `metadata.tax_mismatch` with the order. Skip the check for older sessions
  without the decision, unavailable sessions and renewals. Session lookup
  failure still allows invoice booking, access and mail.

See `payment/stripe-tax-buyer.integration.test.ts` and `payment/buyer-save.integration.test.ts`.

The button waits for the latest preview. Its amount and both summaries use the last Stripe
response, with inclusive and exclusive tax added together for the tax row. Before `confirm()`,
compare the session currency and minor units against the clicked price. A changed price needs
a second click. Trials require zero due now and compare `recurring.dueNext.total` when present,
otherwise display the plan price. Settlement still uses Stripe's paid total and the saved cart subtotal.
Tests in `checkout/stripe-tax-total.test.ts`, `holds/stripe-tax.integration.test.ts` and `stripe-live/tax-total.spec.ts`.

### Access renewal checkout

Only the shop's `POST /api/create-payment-intent` accepts `renewal` with `shown_unit_price` (major units),
`currency`, `shown_days` and `access_version`. The confirmed account supplies the buyer. Check the
[offer](temporal-access.md#access-renewal-after-expiry) before the regular sale window. One Stripe main line,
quantity one, product currency, no coupon, add-on, custom price or repurchase. Keep the profile, tax,
custom field and consent checks. Only a renewal that inherits its price (`renewal_price` empty) from a running
promotion (`is_sale_price_active`) uses the promotion's units and counter; its order records
`metadata.sellf_renewal_sale` and only `limited` holds a unit through `holdCheckout`. An own renewal price never does.

`place_order` locks the product, disputes and access, checks the same offer and stores
`metadata.sellf_renewal={access_id,access_version}` plus the main line's `access_duration_override`.
A repeat placement of the same session is idempotent. A second pending session for the pair gets 409
`renewal_pending` (partial unique index). On refusal close the new session before releasing any secret.
Renewals use a separate signed binding and cannot take part in cart updates in either direction.
Use `renewalSessionKey(slug)` for remembered sessions and the usual `expireOnly` and `PaymentCheck` protocol.
Without the saved pair, the signed-in buyer can send `{productId, expireOnly: true, renewal: true}` from another device.
The server signs the newest pending renewal for this account and product from its saved grant and uses the same
expiration check, including `cancelAction`. A missing order is success. Only confirmed unpaid closure releases the slot during checkout. Both payment modes settle from the saved
session and its account, even with a different billing email. If Stripe sends the PaymentIntent first, wait
for the paid session to be visible before processing it. The saved promotion state keeps a later sale from
counting or blocking the renewal.

A delayed method sends `checkout.session.completed` with `payment_status: unpaid`: the pending renewal order then
gets `expires_at` = now + 30 days (a failed write answers 500), so the cron job keeps the slot and a forgotten order
is still released. Ordinary orders keep their deadline. No further Stripe event is needed: after a rejected payment
the buyer closes it with `expireOnly`. The slot is also released when `expireOnly` by account finds a session Stripe
no longer knows (a named pair never abandons an order this way), and by a full refund of a payment held as
`renewal_access_changed` (a failed write redelivers the refund event; a partial refund keeps the slot).

Recheck at `update-payment-metadata` for direct, just before returning the managed secret otherwise.
Return 401 without a session, 403 `renewal_unavailable` with `reason`, or 409 `renewal_changed` with
`offer` for a fresh confirmation. Never substitute the regular price.
The [renewal screens](temporal-access.md#renewal-screens) use `PaidProductForm` in both modes. A different
quote starts a new checkout awaiting buyer confirmation. `PaymentCheck` with no local pair starts only on
explicit closure from another device. A renewal receipt skips the follow-up offer and product success redirect.
Tests in `tests/unit/orders/renewal-checkout.integration.test.ts` and `tests/access-renewal.spec.ts`.

### Buyer currency

The product page is cached for everyone. `ProductPurchasePage` sets `buyerCurrency` only when the shop converts and
`canConvert` allows the product (one-time, paid, direct, no event); otherwise the page renders and requests as before.
`hooks/useBuyerCurrency.ts` then reads `GET /api/public/products/:slug/currency` (uncached, rate limited): the currency, its
reason (saved choice, country, product) and each offered currency with its applied rate, price-endings flag and
date. Margin and provider stay on the server. The form waits for this answer (4 s, then the product currency),
converts product, add-ons, bundle and coupon once with `lib/fx/buyer.ts`, the module the server prices with, and
always sends the currency. The regular price follows a price ending only while the sale is active. The rate note
promises a final amount unless Stripe Tax adds tax to a net line. The `sellf_currency` cookie is written only by a click on the choice.

`POST /api/create-payment-intent` accepts an optional three-letter `currency` (normalized to uppercase).
Omitting it or naming the product currency keeps the original checkout, irrespective of country or cookie.
Only the server resolves a quote. The shop currency is always offered at the automatic rate, also without a settings
row. A disabled shop, unavailable currency or missing fresh rate returns HTTP 400 `CURRENCY_UNAVAILABLE`. Events,
subscriptions, traditional bank transfers and managed products require the product currency (400
`PRODUCT_CURRENCY_REQUIRED`). The embedded route does not accept a currency yet.

Both answers (new and updated session) carry `currency`, `amount`, `items`, `discount`, `minimumApplied` and, when
converted, `fxRate`, `fxRateAt`, `fxRounding`. The page shows these amounts, not its own, once the order is open.
After `CURRENCY_UNAVAILABLE`, `PRODUCT_CURRENCY_REQUIRED` or `AMOUNT_BELOW_MINIMUM` it returns to the product currency
with one sentence and a new session; after `INVALID_CUSTOM_AMOUNT` it reads the rates again and asks for the amount.
The payment status page shows an unpaid order whose intent is `requires_payment_method` with a `last_payment_error`
(refused or canceled on the bank's page; the session stays `open`) as failed with a way back; every other undecided
payment is `processing` and refreshes itself (`declined` in `lib/payment/verify-payment.ts`).

The browser purchase event of the status page reports what the server event reports: the paid amount and currency of
the stored order as one item of the main product (quantity 1), with the event ID of the order session
(`lib/payment/paid-purchase.ts`). Before an order is stored (subscriptions) it takes the amount Stripe reported; free
access reports 0; an amount that cannot be read sends no browser purchase event. The amount and order session reach only
the buyer's browser (the rule of `forwardBuyerDetails` on the page); `/api/tracking/fb-capi` names the event after the
stored order session and skips an order the webhook already sent.

`priceCheckoutOrder` converts each effective unit price (including sales, bundles, add-ons and set-price
coupons) before quantity and discount allocation. Verify coupons in the product currency. Convert a
fixed discount without price endings; it covers the cart exactly when it does so in the product currency. A
percentage below 100 never zeroes the eligible lines, in any currency (`allocateCouponDiscount`). PWYW amounts are already in the buyer currency. Round their
converted minimum up to a minor unit (400 `INVALID_CUSTOM_AMOUNT`), and apply the Stripe minimum in
the buyer currency (422 `AMOUNT_BELOW_MINIMUM`). Converted sessions explicitly disable Adaptive Pricing.
Each base line is its discounted total divided by the applied rate. Compute the order base amount separately
from the payable charge including local exclusive tax, rounding once in the product currency.

For a bound, reusable session in the same currency, `lib/fx/checkout.ts` reads the pending order's saved
quote including margin, source and timestamp, and price endings from `metadata.fx_rounding`. A session without a
saved quote is replaced by a freshly priced one. `begin_pending_order_update` checks this against the locked
row. Changes to live rates or margins do not affect that cart. A currency change or unsuccessful session
update requires a new session and a fresh quote checked by `place_order`. Completion requires the saved
pricing snapshot for a converted payment. A legacy currency mismatch grants no access.

## Tryb płatności

`products.sales_mode` stores `direct` (default) or `managed`. Only the creation form may suggest
`shop_config.default_sales_mode`. A transition to managed requires `shop_config.managed_payments_enabled`
(initially false), checked by `guard_product_sales_mode`. Product checks require `stripe_tax_code`
(`txcd_` + eight digits) for managed and exclude events, custom prices, subscriptions and a buyer module
with nonempty `bank_transfer_for`. The product trigger and `guard_bump_sales_mode` on `order_bumps`
require matching modes in both directions. OTO is a separate purchase.
Admin RPCs `admin_update_sales_mode_settings` and `admin_update_product_sales_mode` audit both values.
API v1 and MCP keep the audited product mutation. Checkout ignores buyer-supplied mode and code
on the product page and metadata update. Embed rejects unknown fields with HTTP 400.

**Checkout decision.** `lib/orders/payment-mode.ts` reads the mode and code from the server's product
and each selected add-on. Missing or NULL mode means `direct`. The product route and
`CheckoutService.createStripeSession` call `paymentModeProblem` before coupon reservation and Stripe.
`lib/services/product-validation.ts` selects both private fields through the service client for the
active, unarchived embedded product. Buyer access checks still use the buyer client.
The embed obtains the Stripe client before reserving a coupon. For managed session errors,
only the server log receives Stripe's type, code, parameter and message.

- A mixed cart returns `BUMP_SALES_MODE_MISMATCH`. Managed requires the live shop switch and a
  [Stripe-eligible tax code](https://docs.stripe.com/payments/managed-payments/eligibility#eligible-tax-codes)
  on every line. Keep the local list in `lib/stripe/managed-tax-codes.ts` current.
- Refuse subscriptions, custom prices, events (including bundle components), nonzero VAT on a net price,
  bank transfers (including the buyer profile option) and quick pay from a transfer link. Check add-ons too.
- An embed requiring terms returns HTTP 422 `STANDARD_CHECKOUT_REQUIRED` with `productUrl`.
  Collect the consent on the product page before displaying payment. Refusals use `managedCheckout`
  messages in `src/messages/{en,pl}.json`. A Stripe failure allows retry in the same mode only.

**Embed (`/embed/v1/checkout.js`).** A simple managed product is placed and opened like any embedded sale
(origins, captcha, limits, language, attribution, return URL, coupons with their holds and minimum). The mode
refusal comes before the coupon is reserved. The embed collects no fields, so the route answers
`STANDARD_CHECKOUT_REQUIRED` before captcha for a managed product with a required custom field or a required phone
(`managedNeedsProductPage`); a direct sale is unchanged. The loader (modal and inline) says "cannot be purchased,
contact the seller" for `MANAGED_*` / `BUMP_SALES_MODE_MISMATCH`, "try again" for `MANAGED_SESSION_FAILED`, and never
retries a refused session without the buyer's coupon. A `buyer` profile module does not redirect: Stripe collects the
buyer, so the paid order can be `completed` with `order_details.details_missing` (measured on the sandbox).

**One-time offer.** The offer is a new order in the target product's own mode, with the offer's coupon and deadline,
in both directions and after a bundle. Tests: `tests/unit/orders/managed-embed.integration.test.ts`,
`tests/managed-embed.spec.ts` (Stripe page cases need `MANAGED_SANDBOX=1`).
Every checkout opened with `oto=1` shows the decline link (`OtoDeclineButton`, rendered by the checkout forms, not by a
template) until the buyer has access: to the downsell when the address carries one, else back to the purchase.
Test: `tests/offer-decline.spec.ts`.

**Panel and switch.** `MANAGED_PAYMENTS_UI_ENABLED` (on since 2026.12.7) shows the shop switch and the product
choice; a shop starts with `managed_payments_enabled = false` and `default_sales_mode = direct`. Turning the switch
off refuses new sessions only: a session opened or paid before it still settles by webhook or status page, and refunds
and disputes are applied as before (`tests/unit/orders/managed-switch-off.integration.test.ts`,
`managed-events.integration.test.ts`, `tests/managed-switch-off.spec.ts`). While off, the settings section lists the
non-archived managed products (`listManagedProducts`). Seller guide: docs-site `payment-mode.md`.

**Session contract.** `lib/orders/checkout-order.ts` builds managed sessions separately in
`buildCheckoutSessionParams`. Both entries send `managed_payments.enabled=true`, `mode=payment`,
`ui_mode=embedded_page`, `redirect_on_completion=always`, `return_url`, `locale`, `customer_email`,
`client_reference_id`, `metadata`, `expires_at`, `payment_intent_data.metadata` (installation marker only)
and `line_items`. The product route returns `uiMode` to select the form. The pending order uses the Stripe expiry.
`lib/services/checkout-line-items.ts` prices each discounted line once in the product currency, always
`inclusive`, with its own `price_data.product_data.tax_code` and product metadata (`product_id`, `is_bump` on add-ons).
Omit local tax rates, automatic tax, tax ID and billing settings, invoices, Customer creation, receipt email,
statement descriptors, Adaptive Pricing, custom text, consent and payment method settings.

**Order and cart.** `pendingCheckoutOrder` supplies `sales_mode` to `place_order`. Its helper
`_place_order_without_event` checks the mode against the locked products, refuses managed with `fx` or
a transfer, and returns the existing managed order for a matching session retry. Read NULL on old orders
as direct. Managed cart changes always open a new session. `lib/stripe/checkout-session-update.ts`
declines reuse and the route calls `expireBoundCheckoutSession`. An older paid session settles once
against its own saved lines. Store `presentment_amount` and `presentment_currency` together, with
`tax_liability` independently nullable (`stripe`, `shop` or `review`).

**Panel and product page (MP5).** `MANAGED_PAYMENTS_UI_ENABLED` in `lib/orders/payment-mode.ts` (`false` until the
release guide package) hides the shop setting (`ManagedPaymentsSettings`, action `lib/actions/sales-mode.ts`) and the
product form's choice (`PaymentModeSection`); a hidden choice saves no mode. The form and the server share
`managedProductProblem` (API v1 create, and any PATCH touching a field the rule reads, via
`lib/api/managed-product-guard.ts`); `ProductFormModal/sales-mode.ts` adds bundle events and add-ons of the other mode. The add-on
editor offers the main product's mode only. The product page follows the data, not the flag: `ProductPurchasePage` marks
a managed product and `ManagedCheckout` shows e-mail (all guests), own profile modules (phone, participants;
buyer and recipient are Stripe's), custom fields and terms. One `POST /api/create-payment-intent` checks them all
(required custom fields; terms for a guest, `MANAGED_TERMS_REQUIRED`), saves them with the order, holds a limited code
or sale unit for the new session and only then returns `clientSecret`. The session is remembered in local storage per
product, so another tab of the same browser closes it before opening its own. "Change the order" uses the
displayed session’s own client secret and binding token held in component state even if storage is unavailable. With
`tax_mode='stripe_tax'` a net price is refused unless its rate is an explicit 0. A transfer order of a product moved to
Managed Payments has no online-payment button. The status page reads the mode saved on the order.

### Managed Payments settlement

For a paid one-time session, `lib/payment/managed-order.ts` reads the order by session ID. The saved
`sales_mode` survives product edits and disabling MP. A managed session needs its placed order.
Use the saved product and coupon, and the saved user ID and email for an account purchase. A guest
uses `customer_details.email` from the paid session. An account buyer returning signed out needs a
login link whether verification or the webhook completes the payment first. The public verification
response for a signed-out visitor contains only status and flow fields. A different signed-in account
cannot claim the guest order or read its details. Keep the existing instance checks, completion
RPC, license key per order and product, mail receipt and webhook delivery key.

A managed PaymentIntent normally carries only `sellf_instance`. Resolve its session with
`checkout.sessions.list({ payment_intent })` and check its marker and saved order. An own intent
whose session is missing or still unpaid needs redelivery. A paid managed session uses the same
completion path as `checkout.session.completed`. Verification accepts either Stripe reference.
A one-time Link invoice has no subscription and its early `invoice.paid` is acknowledged.

`fulfillPaidOrder` reads the order mode and `tax-snapshot.ts` records Stripe's totals, line taxes,
rates and reasons even when automatic tax is absent. Amounts are minor units in the session currency.
Store any `presentment_details` separately in minor units with an uppercase currency. A failed
Stripe request or database write keeps fulfillment pending for retry. A successful response with
missing totals (`unavailable`), unmatched lines or missing line amounts (`partial`) sets liability to
`review` and logs the reason without buyer data. Keep known amounts, leave unknown net amounts null,
and deliver the license, mail and purchase webhook with the recorded tax status. Missing country or any missing tax
reason gives `review`. With complete reasons, use [Stripe coverage](https://docs.stripe.com/payments/managed-payments/tax-compliance)
for the destination, including zero-tax sales. For JP and SG, read `shop_config.country` only for those
destinations. A known foreign shop gives `stripe`. A domestic shop or missing shop country gives
`review`, as does RS because registration is unknown. Only the server writes the four
order fields. See `tests/unit/payment/managed-settlement.integration.test.ts` and `managed-tax.test.ts`.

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

## The order says what was paid (2026.12.6)

- `_apply_cart_version`: a main-line quantity different from `order_details.quantity` overwrites it and removes `participants`. `submit_order_participants`, its route and page count people from the `main_product` line (`orderSeats`).
- Claimed order-bump guest rows and the 100% coupon branch pass the bump's `access_duration_override`.
- The dashboard counts pending and abandoned orders with `checkout_holds` but no `form_confirmed` as opened only. The status and `order.abandoned` delivery are unchanged.
- `set_payment_order_details` / `set_payment_order_buyer` (not `p_only_if_missing`) set `metadata.form_confirmed`; `mark_checkout_details_missing` adds `missing_modules: form` to a `checkout_holds` order without it. `custom_field_values` change only while pending.
- `POST /api/orders/participants` (without a valid token) and `grant-access` accept the cookie only for `isOwnPageWrite` requests.
- A failed participant reminder sets `participants_mail_retry_at` (+6 h); the queue skips it until then.
- `generate_oto_coupon` without a transaction returns the newest coupon of the offer and address, also a purchase one.
- PaymentIntent paths take `metadata.email` before `receipt_email`.
- Tests: `tests/unit/paid-cart/`.

# Guest Checkout to Registered User Flow

1. Guest purchases product → stored in `payment_transactions` with email
2. `guest_purchases` table links email to purchase
3. User later registers with the same email and confirms it
4. `handle_new_user_registration()` claims on confirmed INSERT; `handle_user_email_confirmation()` claims on NULL → confirmed UPDATE
5. Access granted via `user_product_access` table

This pattern allows purchasing before account creation, critical for conversion optimization. Buyer details of a guest order are unverified (anyone can order for any address), so they never reach `profiles` on their own: `migrate_guest_payment_data_to_profile` (before the claim attaches the transactions) stores one proposal per account in `guest_detail_proposals` (latest completed guest order; company, tax ID and address only with `needs_invoice`; nothing for an empty order or an account that ever had a proposal). The signed-in owner reads and decides it through `get_guest_details` / `decide_guest_details` (account from `auth.uid()`; confirm writes the proposed fields over the profile, a decision drops the data and keeps the state). `finishSignIn` sends the buyer to `/auth/guest-details?next=` once (`take_guest_details_screen`); the profile page shows the card while it waits. Checkout prefill reads `profiles` only. Tests: `tests/unit/auth/guest-details.integration.test.ts`, `tests/unit/auth/callback-guest-details.test.ts`, `tests/guest-details.spec.ts`. Subscription-created passwordless accounts remain pending; subscription access is deferred by `defer_subscription_access_until_confirmation()` and restored for active/trialing subscriptions on confirmation.

**Stripe customer:** `getOrCreateStripeCustomer` gives a guest a new Stripe customer when a subscription needs one. A signed-in buyer without a mapping gets the customer found by e-mail only when its `metadata.sellf_user_id` is their account, otherwise a new one. An account is linked to a Stripe customer only by a purchase that account made: the subscription webhook writes `stripe_customers` only when `metadata.user_id` is the subscription's account, and only when the account has none. A saved customer without `metadata.sellf_user_id` of the account is replaced by a new one. A subscription with `metadata.user_id` belongs to that account and uses its address; a value that is not a UUID counts as a guest, and for guests the Stripe e-mail decides.

# Participants added after payment ("add later")

A product whose checkout profile has `participants` with `required: true` and `allow_later: true` lets the buyer
pay with an empty list. The paid order then awaits participants (`order_awaits_participants`). Cron
`participants-reminders` (every 15 min) mails the buyer at most twice (`mail_kind=participants_needed`): 24 h after purchase
(`participants_mail_sent_at`) and, for products with an event session, 2 days before it (`participants_reminder2_sent_at`;
it supersedes a pending first reminder; dateless products get only the first), via `list_participants_reminders_due`
(never for orders paid outside Sellf, provider kind `external`),
with a signed link `/{locale}/order/:id/participants?token=` (`lib/orders/participants-token.ts`, 180 days; the
signed-in owner needs no token). `POST /api/orders/participants` validates like checkout and calls
`submit_order_participants`, which stores the list once and commits `order.participants_updated` to `business_events`
in the same transaction. Sellers see waiting orders in the payments page panel (`list_orders_missing_participants`).

<!-- Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged. -->

### Coupon email restrictions

The normalize_coupon_emails trigger trims, lowercases and deduplicates allowed_emails in first-seen order for all writers. API validation checks trimmed input before insertion. During the 12.7 upgrade, older free OTO codes colliding after normalization keep their IDs and roles. Only those older copies (legacy_oto_duplicate) are outside the unique index. New inserts always participate when eligible.

### Set-price coupons and cart tracking

On the paid checkout, wait for account lookup before checking a URL coupon. Use the account address for a signed-in buyer. A rejected code stays editable with a localized message and the regular total. Do not substitute an automatic coupon.

`set_price` coupons use a currency-matched final unit price for the main line only.
Shared coupon allocation receives line quantity; bumps retain their price. Saved
order lines retain list and discounted totals separately. Zero uses existing free
access. Native checkout emits `add_to_cart` once on entry to payment through the
existing analytics-consent gate; its payload includes quantity and selected bumps.

### What the buyer reads

`localizeProduct()` (`lib/products/localized-read.ts`) puts the `content_config.localized.<locale>` text into `name` / `description` and keeps the base in `canonical_name`. Pages, the Stripe line (`buildStripeLineItems` `texts`, main product only) and purchase mails use the translation; order lines, webhooks and analytics events use the base name. `useReloadAfterSignOut()` reloads checkout and product pages of a buyer who signed out in another tab, never during a payment. Tests: `tests/buyer-view.spec.ts`, `tests/unit/buyer-view.test.ts`, `tests/unit/localized-purchase-name.integration.test.ts`.

### Data Flow Patterns

**Purchase Flow (on the admin panel):**
1. Buyer visits `/p/[slug]` → clicks Purchase
2. `/api/create-embedded-checkout` creates a Stripe session
3. Buyer completes payment in Stripe Embedded Checkout
4. Stripe webhook → `/api/webhooks/stripe` records the transaction
5. Guest payments land in `guest_purchases`; authenticated buyers get a row in `user_product_access`
6. Buyer redirected with `session_id` → `/api/verify-payment` confirms access

**Direct on-site checkout cart changes (W219):** `/api/create-payment-intent` (Checkout Session, `ui_mode: 'elements'`) updates the buyer's open session on a quantity / add-on / coupon / amount change instead of creating another one. Invariant: a paid payment always settles, whatever the order of cart change, Stripe update and payment (W219b). `begin_pending_order_update` stores the new cart as the next row of `checkout_cart_versions` (version 1 = the placed cart) and locks the session (a second update within 60 s → HTTP 409 `CHECKOUT_UPDATE_IN_PROGRESS`, the browser retries); `checkout.sessions.update` replaces `line_items` + metadata (also `payment_intent_data.metadata`) incl. `sellf_cart_version`; `finish_pending_order_update` makes the version the saved order only when Stripe's answer carries that version and the cart's subtotal (then the reservation of a dropped coupon is released). After a failure, timeout or unclear answer every version stays. Replacement waits for the previous payment outcome. The webhook / verify-payment pass `cart_version_param` (from session metadata) to `process_stripe_payment_completion_with_bump`, which applies that version before the amount checks. A new session (old one expired, row `abandoned`) also when Stripe cannot change it: other email/language/return URL, event seats or subscription, once the old session can no longer charge. Sessions with another installation's marker are never updated nor expired. Coupons are priced into line amounts, never Stripe discounts. @see `admin-panel/src/lib/stripe/checkout-session-update.ts`.

**Waiting for the previous payment.** Before replacement or free access, `create-payment-intent` checks the bound session, including a remembered `ownSession`. A bank transfer order runs the same check, `releaseCheckoutSession` (see [bank transfers](bank-transfers.md)). Both pass it the buyer's verified session id: for a session Stripe no longer knows (`missing`), the local pending order is abandoned, which frees its seat and coupon hold. A Stripe client that cannot start gives 503 and no order. `coupons/verify`, like the two order routes, does not count the own session's coupon hold, also for a guest session after sign-in. The same check serves `expireOnly`, with its own limit of 60 requests per five minutes per account or network. A paid session, a completed trial with `no_payment_required` or a succeeded intent returns HTTP 409 `CHECKOUT_PAYMENT_PAID`. For `processing`, `requires_capture` or an unresolved complete session it returns 409 `CHECKOUT_PAYMENT_PENDING` and keeps the order and holds intact. A complete unpaid one-time session with a canceled intent or one requiring a new payment method can be retired.

**Payments from another device.** Before a one-time session or free coupon access, the route also checks the signed-in buyer's other pending sessions for the product (`pendingAccountSessions`, shared with bank transfers, renewals excluded). An unpaid one is closed; a paid, processing or bank-approval one returns 409 with its `cardSession`, which `PaymentCheck` follows; a failed lookup or Stripe error returns 503 and opens nothing. What that session holds (event seat, coupon use, sale unit) counts as free for the same account in the route, `/api/coupons/verify` and the public availability (`holdingSessionId`), so the page shows the held date and price instead of switching to another. Signed-out buyers can only check a remembered session. Subscriptions have no pending order to look up.

**Guest checkout after sign-in.** For a confirmed account, include pending guest orders for the same product and account email, including before a transfer or a 100% coupon grant. Use the normalized address from Auth and the order's `customer_email` (trigger `normalize_purchase_contact`). Skip `PENDING_GUEST_EMAIL`, renewals and non-Checkout IDs. The server signs each ID with the order's original `user_id` (null for guests). The browser receives only the ID and signature. Opening a session saves any known address. On the product page, Managed Payments collects it before opening Stripe. For Elements opened without an address, `update-payment-metadata` saves it with delivery consent on **Pay**, before confirmation, with or without a checkout profile. When the same guest updates that cart without supplying an email, pass the saved address to `begin_pending_order_update` so it can match the pending order. Keep the Stripe cart metadata unchanged. Settlement still uses the paid address.

**Which checkout comes first.** Keep the tab's own pending session first. For other devices, `pendingAccountSessions` lists account orders before guest orders, newest first within each group. Use this order for coupon, sale and seat checks, including availability and transfers. `releaseCheckoutSessions` closes up to five at once and reports the first refusal in list order before starting another batch.

**Pay after sign-in.** In Elements, `update-payment-metadata` calls `guestPaymentAtPay` for one-time account purchases before taking holds. It checks matching guest sessions again in case the address was saved after the form opened. Settlement assigns the account to a guest order, so also check for a completed guest checkout (original `metadata.user_id` empty) whose order granted this product to the account since its form opened. Grant and form times are compared as instants. Earlier purchases stay eligible for repeat checkout. Before answering paid, close the account's own unpaid session, so the next visit opens a new one; if it cannot be closed, answer that refusal instead. A 409 carries the guest pair to `PaymentCheck`. An unpaid guest order returns only `ANONYMOUS_FIELDS` from `verify-payment` and no buyer email on the status page. Keep subscriptions, renewals and tax previews separate.

**Concurrent requests.** Requests running side by side are ordered by the database (`private.checkout_claims`, one row per account and product, deleted with either). Right before closing the earlier sessions the route calls `claim_checkout` (`claimCheckout`), which stores a new token and, in the same transaction, returns the pending sessions saved before it; the newest request wins. `place_order` (`p_order.checkout_claim`) and `grant_free_for_user` (`p_checkout_claim`) lock that row in their own transaction and refuse an outdated token, so an older request saves no order and gives no free access: its Stripe session is expired and it answers 409 `checkout_session_expired`. The same lock makes a newer claim wait for an order that is just being saved, and the list is read by a separate statement after that wait, so that order is always on it. The route adds only matching guest orders after the claim. It never rereads the account list because an overtaken request must leave the newer session open. The older request is refused when it saves. A listed session paid before it is closed answers 409 with the payment check. After closing, access is checked again: an order paid before the claim is not listed, but its payment and access are saved in one transaction. Keep the order of operations. Claim with the account list, add guest sessions, close, check access, then save. Guests, renewals, bank transfers and direct free claims carry no claim. The page offers **Start a new checkout** beside the expired-session message; a Managed Payments product shows the message with **Try again**. See `tests/unit/orders/card-release.integration.test.ts` and `tests/stripe-live/guest-sign-in.spec.ts`.

For a complete unpaid subscription, `incomplete_expired` already counts as closed, and `canceled` does once its first invoice is no longer open (an earlier check may have failed to void it). Otherwise check the latest invoice payment. After a failed first payment, recheck the session, invoice and payment before calling `endInStripe`. A successful retry wins and an unsettled payment keeps the checkout waiting. After ending the subscription, read the first invoice again. Stripe can void it automatically for an incomplete subscription. Void any still-open invoice because stopping automatic collection leaves it payable. If either call fails, return 503 without changing the order or removing checkout fields.

An open session awaiting bank approval (`requires_action`) returns 409 `CHECKOUT_PAYMENT_ACTION` on return, reload and polling. The queue retains the last session’s cart key across errors. Only a different cart key on replacement, leaving for a free or invalid cart, or an explicit restart requests `cancelAction` before the deadline. After 90 seconds, automatic restart requires a fresh check that still returns `CHECKOUT_PAYMENT_ACTION`. Returning to a visible tab discards stale responses and checks immediately. **Start over** shows cancellation progress through retries. Even then, wait for Stripe to confirm expiration. If Stripe refuses because the session changed, read its result again. A foreign session stays untouched. Only `resource_missing` on the Checkout Session itself means closed without local writes. Other lookup failures return 503.

After a lost confirmation or a payment conflict, `PaymentCheck` replaces payment and free access. It retries only the bound `expireOnly` request with increasing delays (3–30 seconds). The first check waits three seconds because the intent can briefly require a payment method before bank approval starts. Processing ends the approval timer. On success forget only the matching saved session before the usual `/payment/success` return, including trials and redirects to one-time offers. On confirmed closure the queue resumes with the latest cart and shows any confirmation error. When the attempt ended without a requested cancellation, the form says the payment did not go through. A 403 also clears the matching pair, including on free checkout. Tests in `tests/unit/api/create-payment-intent-route.test.ts`, `tests/unit/api/checkout-session-update-consistency.test.ts`, `tests/unit/holds/reopen.integration.test.ts` and `tests/unit/checkout/purchase-intent.test.ts`.

**Returning to card payment.** When the payment form leaves the page (free selection, existing access, error), `PaidProductForm` also forgets the closed session, even while Stripe is initializing; returning to payment opens a fresh session with the current buyer email. An invalid quantity or amount closes the session but keeps the form mounted with **Pay** disabled, so retyping a quantity during a cart update keeps the entered card. While a payment is processing the form holds the coupon it started with; a late automatic or offer coupon applies once the attempt ends. Only updates to a live paid cart wait for Stripe's update handler. Switching to a bank transfer pauses the queue and keeps the card fields mounted. Tests in `tests/checkout-session-recovery.spec.ts`, `tests/checkout-profile.spec.ts`, `tests/cart-regressions.spec.ts` and `tests/unit/checkout/cart-form-preservation.test.ts`.

**Signing in during a purchase.** Both order routes use `checkoutUser`. An absent or invalid login allows guest checkout. A temporary lookup failure returns 503 and keeps the payment for retry. The role cache is optional even during initial account lookup.

The tab keeps separate pairs per product and buyer in memory and session storage. An account uses its own pair first. Without one it can name the tab’s guest session as `ownSession` (`closed`), including after signing in with the same email. Managed checkout uses `readManagedSession`. The queue carries the original buyer with each session. Only that buyer continues the session. Switching accounts removes the previous account’s card fields and `PaymentCheck` while keeping its saved pair. Signing in preserves an ongoing guest check. The server honors `cancelAction` only with a verified `ownSessionId` or `accountSessionId`. `ownCheckoutSessionId` allows a guest binding after sign-in only outside renewal. Tests in `tests/checkout-payment-switch.spec.ts`, `tests/unit/checkout/transfer-card-session.test.ts` and `tests/unit/lib/remembered-session.test.ts`.

**Buyer fields outlive a Stripe session (W456):** a new session can arrive at any moment while the buyer types. `PaidProductForm` owns the buyer fields, including the standard invoice and supporter consent through `usePaymentDetails`, even when expiry temporarily removes `CustomPaymentForm`. The latter carries no session key; only `StripeFields` (Payment Element and `useCheckoutElements()`) sits in the keyed `CheckoutElementsProvider` passed as `renderInSession`, and reports its state up. During payment the provider keeps its theme and key until processing ends. A new buyer field goes into the form, never into the provider; messages and expiry reset with `clientSecret`. `useInvoiceData` loads a saved profile only for a signed-in account, so a guest's name field is never locked. @see `admin-panel/tests/checkout-guest-email-typing.spec.ts` (@W456).

**Buyer address check (N1, 2026.12.2):** the server that places or changes the order decides whether the buyer address is accepted: `create-payment-intent` (address known at creation), `update-payment-metadata` (every save before `checkout.confirm()`; `buyerEmailProblem()` in `lib/checkout/buyer-email.ts`, signed-in buyers checked by their account address, 400 `code: "invalid_email"` + `detail`), bank transfer and free orders. The card payment path has no per-address limit; bank transfer orders (`bank_transfer_identity`, 10 per hour per e-mail or NIP) and free orders (the sign-in mail limit, 5 per day per inbox) do. The on-site checkout never calls the public `/api/validate-email`, whose per-address hourly limit only slows address enumeration there. @see `admin-panel/tests/unit/checkout/payment-form-feedback.test.ts` (@N1).

**Cookie writes (2026.12.6):** `create-payment-intent` and `POST /api/refund-requests` answer 403 before reading the
body unless `isOwnPageWrite(request)` (`lib/security/session-write-guard.ts`): the shop's own pages, also in a frame or
on its `www` address, and clients that are not browsers. The other routes that need JSON compare the media type with
`isJsonContentType`.

**Cookie consent at Pay:** Both standard and profile orders require a successful [pending consent update](purchase-attribution.md) before Stripe Elements confirmation.

**Embedded Checkout (on a seller's external page):**
1. Seller pastes the `<script src=".../embed/v1/checkout.js" data-...>` snippet
2. Loader fetches `/api/embed/checkout-session` for paid products (anonymous, captcha-gated).
   Paid events require a session selection on the product page (`422 STANDARD_CHECKOUT_REQUIRED`).
   The embed sells one unit. If the profile requires more, the loader links to the product page.
3. `CheckoutService` validates the product, coupon (`verify_coupon` reserves it for 15 minutes when the email is
   known) and amount, then `createCheckoutOrder` (`embedded_page`) creates the session and saves the pending order:
   `pricing_snapshot_version`, lines, `coupon_id`, `embed_session_id`/`sf_attr_ref` in metadata, `pending@sellf.app`
   for a guest whose email Stripe collects, expiry = session expiry. Completion reports `pricing_source = 'snapshot'`;
   an unpaid session becomes `abandoned` (funnel, abandoned carts, `order.abandoned`), as on the product page.
4. In direct mode the embedded PaymentIntent carries only the installation marker. Its success event leaves the order pending
   for `checkout.session.completed` or `verify-payment`, which backfill buyer details from the session before
   fulfillment can issue an invoice. Elements keeps full PaymentIntent metadata. When that intent completes an
   order, both verification and the webhook backfill from its Checkout Session, falling back to
   the intent metadata for standalone payments. See `tests/unit/payment/buyer-save.integration.test.ts`.
5. Free products go through `/api/embed/free-access` (captcha + magic link)

### Free checkout field context

Free magic-link requests validate custom answers before email and persist them in service-only `free_grant_contexts`.
The redirect carries only an opaque request UUID; authenticated lookup is bound to the verified email and product.
`grant_free_with_context` copies answers into `user_product_access.custom_field_values` before the access event is captured.
The signer and lead event read that saved snapshot. Other-login pending grants consult the same store even without an auth metadata marker.
The older marker RPC remains supported for existing links; consumed contexts expire separately from the durable access snapshot.
Manual license domains follow the product's `_sellf_license_domain` definition; products without that field issue unbound tokens.

## Free products, seller minimum and claims

- **Free:** `public.is_free_product` / `isFreeProduct()` (not an event; price 0 without custom pricing, or custom
  pricing with minimum 0). Used by the claim RPC, `is_free_claimable_product`, the `user_product_access` insert
  policy, embed routes and lead forms (the last two also require price 0). Fixed coupons must cover
  `greatest(price, minimum)`.
- **Minimum:** `belowSellerMinimum()` (card checkout, embed service, bank transfer) and `_price_order_lines` for
  the main line; without `custom_price_min` it is `currency_minimum_charge` (SQL twin of `minimumChargeAmount`).
  An order already placed pays its saved price.
- **Add-ons:** price `order_bump_price` (in `get_product_order_bumps` and payment completion); visibility
  `order_bump_on_sale` (function and the public `order_bumps` policy).
- **Claim RPC:** required form fields need the account's `free_grant_contexts` row; coupon attempts 20/hour;
  with a coupon it answers TRUE only when the coupon was used.
- **Links:** `/auth/product-access` grants only with `free_grant`; `payment-status` without a payment never
  grants. External sign-in saves the request in `/auth/callback` only when the free form set `sf_free_claim`.

Tests: `tests/unit/free-rule.integration.test.ts`, `tests/free-and-minimum.spec.ts`.

**Add-on countdown.** A bump price below the regular one with `urgency_duration_minutes` is a counted offer
(`lib/orders/bump-offer.ts`). `GET /api/order-bumps` starts it and keeps the deadline in a signed httpOnly cookie per
add-on (`sf_bump_offer_<id>`). Only that signature, unexpired, gives the special price (`loadCheckoutBumps`, transfer
route); anything else pays `original_price`. The answer of `create-payment-intent` names `endedBumpOffers` so the page
shows the new price before "Pay"; a transfer form sends `shownBumpOffers` and gets 409 `BUMP_OFFER_ENDED`. The saved
order lines keep the charged price; converted orders also save `base_bump_prices` for the sale counter. Tests:
`tests/unit/orders/bump-offer.test.ts`.

**Waitlist outside the sale window.** RLS hides such a product from visitors. The product page, checkout page and
waitlist signup read it through `findWaitlistProduct` (service role, public columns, active + waitlist + outside the
window); nothing else does. Tests: `tests/unit/waitlist-out-of-window.integration.test.ts`, `tests/waitlist.spec.ts`.

## Bundle components: one grant path

`grant_bundle_components(user, bundle, transaction)` is the only code that gives a bundle's components. Callers:
`grant_product_and_bundle_components` (purchase, bank transfer, guest claim, transfer settlement; with an order it grants
the order's recorded composition, see `order_granted_components` / `order_bundle_components`),
`grant_free_product_access_impl` (free claim) and `mutate_access` action `grant` (panel **Grant access** through
`mutate_access_audited`, `POST /api/v1/users/{id}/access`, `/api/users` single grant). On a purchase and a free claim each component goes through
`grant_bundle_component_access`: its own `auto_grant_duration_days`, an active component is extended by that period, a
permanent one stays permanent, `grant_source = 'bundle'`, and the access triggers write its `audit_log` row and
`access.granted` event in the same transaction. A failed component is logged in `admin_actions`
(`bundle_component_grant_failure`, written directly so a buyer's claim does not spend their log limit) and does not
block the others. Claiming a free bundle again gives only the components the buyer is missing (`p_missing_only`, only
for a bundle access with `grant_source = 'free'`, only when one is missing, within its own limit `bundle_component_retry` of 20 an hour, so a
component that keeps failing cannot fill `admin_actions` and the retries do not spend the buyer's claim limit; over
the limit the claim is refused), and only while the bundle is open to a free claim now (`is_free_grantable_now`: one-time,
inside its window). The shop takes the same path as the API: `grantFreeProductAccess` calls `grant_free_product_access`
also when the buyer already holds the product (answer not read; skipped in maintenance), so a repeat claim retries the
missing components and records a claim made during a bundle granted by hand as a source of its own. `grant_free_with_context`
marks the saved request as used only when the buyer ends with a source of their own. A bundle component must stay one-time:
`guard_bundle_component_shape` (trigger on `products`, `bundle_component_in_use`) refuses turning a component into a
subscription or a bundle; panel, API and MCP all save through `mutate_product_as`, so that is the one place of the rule.
History import does not expand bundles.

### A bundle granted by hand

`mutate_access` `grant` passes the bundle access id, so each component goes through `grant_manual_bundle_component`:
it ends at `LEAST(own period from the current end, bundle term)` and never earlier than it already did; with a bundle
without a term it gets its own period as on purchase. `bundle_manual_components` (bundle access, component access,
period, `grant_version`) records the source; `access_entitled_end` reads it as a link of the period chain, capped at
the bundle access as it is now, and `retain_independent_access` leaves this write alone (`sellf.manual_bundle`). So:

- `revoke` of the bundle access deletes the component unless something else gives it (order, subscription, transfer,
  another bundle, a grant or claim of its own, a hand-set deadline, an open dispute); otherwise only this grant's
  period is taken back;
- `update` of the bundle end recomputes the components (`sync_manual_bundle_components`), also back to life: an
  expired bundle extended brings back a component whose own period, counted from the grant, has not run out;
- a deadline set by hand on a component afterwards wins over the link; a refund or dispute never removes the link;
- the composition is the one at grant time; later changes of `bundle_items` do not apply;
- a subscription-owned component is linked but not changed while the subscription lasts; when it ends (also a
  subscription started after the grant), `release_subscription_access` (see temporal-access.md) takes the access off
  the subscription and `recompute_product_access` gives it the later of the bundle term and the paid period;
- a free claim of a component the buyer holds only through the bundle records it as the buyer's own `add` period
  (from the claim, the product's period or permanent; the end never shrinks), so a revoke of the bundle leaves it.
  Only a claim open to anyone now does (`is_free_grantable_now`, no coupon): otherwise it succeeds without a source
  and the coupon stays unused;
- every component change writes, beside the access trigger's row (the data, no actor), one `audit_log` entry naming
  the administrator (`performed_by`) or API key (`new_values.actor`), the same pair as `mutate_access_audited`;
- routes report components that could not be given as `failed_components` (`failedBundleComponents`), and the panel
  names them.

Tests: `tests/unit/bundle-manual-grant.integration.test.ts`, `tests/unit/bundle-manual-subscription-end.integration.test.ts`,
`tests/api/bundle-access-grant.test.ts`.

## Holds of a payment session (2026.12.6)

`coupon_reservations` rows with a `session_id` hold one coupon use and/or `sale_quantity` units for one Checkout Session
(rows without one are the per-address reservations of `verify_coupon`). `hold_checkout_session` is the only writer:
the holds of `p_session_id` never count against it, and it stores only with `p_store` and only for an order still `pending` (otherwise `reason: 'closed'`, answered as 409 `checkout_session_expired`). "Pay" (`update-payment-metadata`)
holds; the embed holds when the session opens and first takes over the buyer's own hold (`takeOverHolds`: same e-mail,
network, product; the old session is expired first, a paid one keeps its hold); opening the on-site checkout and the transfer
form only check, with the session bound to that checkout excluded (also in `verify_coupon(p_session_id)`). After a successful check without a unit hold, `holdCheckout` reads the product again. A sold-out sale has no active
unit count. For a non-event at the sale price (before coupons, in the product currency), sold plus requested above
the limit still means 409 with zero left. A coupon alone can set `limited`. A date ending alone keeps the saved price.
The hold takes
the order row lock first, as the payment completion does. The page keeps `clientSecret` + `bindingToken` per product and buyer in memory and
session storage (`lib/checkout/remembered-session.ts`). When the page expires the session itself it marks the pair
closed: it is then only named (`ownSession` to `create-payment-intent`, the pair to `coupons/verify`) so the buyer's own
hold is free for them, never continued; `create-payment-intent` also expires it before it creates the new session, for a page whose last request was lost (a paid or bank-pending session stays). A rejected binding is forgotten. A temporary Stripe failure keeps the pair for the next check.
Sessions with a code that has a total limit, or a limited sale, expire after 60 minutes. A per-person limit alone keeps
the session; its hold ends after at most 60 minutes, and completion counts the person's redemptions again; the five-per-network cap applies to codes with a total limit. A trigger releases on
`abandoned`/`cancelled` and on a coupon change; a successful completion deletes the hold. Unpaid transfers count as
taken units (`sale_units_left`), checked at placement by the `check_transfer_sale_units` trigger. Orders carry
`metadata.checkout_holds`; paid without a hold after the limit, they are held for the seller (`recordHeldPayment`).
`payment_transactions.held_coupon_id` / `held_sale_quantity` remember what was held. A coupon is checked at "Pay" for the address
the session was opened with when there is one (Stripe keeps it); a session opened without an address takes the one the
buyer types, and completion counts the per-person limit for the address that paid (over it: held for the seller). Tests: `tests/unit/holds/`.

## A grant that fails

`grant_product_and_bundle_components` answers `success: false` when the main product gets no access (a disabled
product keeps answering success). A paid order is still recorded; a guest purchase (also its add-ons) stays
unclaimed, with the other grants of that claim undone, so the next claim finishes it.
Test: `tests/unit/rare-order-outcomes.integration.test.ts`.

## Consent to immediate delivery (2026.12.7)

`lib/orders/delivery-consent.ts` (groups by text; an accepted entry is `{text, productIds}` with the same set) and `-server.ts`
(products from `payment_line_items`, snapshot). `update-payment-metadata` and `orders/bank-transfer` refuse with
`DELIVERY_CONSENT_REQUIRED` and the current groups. The record is `payment_transactions.delivery_consent` (transfers: passed in
order metadata and moved by trigger `take_order_delivery_consent`; subscriptions: `subscription_checkout_fields`, copied on the
first invoice). A confirmed W219 cart change clears it. A taken payment always settles: a client that confirms in Stripe
without our "Pay" leaves no record. No field for free and Managed Payments; `requiresStandardCheckout` keeps such products
out of the embed. Tests: `tests/unit/delivery-consent/`, `tests/delivery-consent.spec.ts`.

The payment status page uses the same reference for transaction_id and the purchase event ID.
Use the stored or verified Checkout Session, the intent for a verified sessionless payment,
or the invoice for subscriptions. Skip tracking if the reference is uncertain.
The subscription invoice handler emits invoice.paid without a separate server Meta Purchase.

Card checkout uses the signed-in account email even after late sign-in or a different email in the link. It localizes invalid_email responses and focuses the account address text or the editable guest field. Disposable addresses have their own explanation.
Free checkout announces sending and confirmation in a persistent status region and failures as alerts.

ProductPurchaseView owns the main landmark across templates, including embedded layout. PaymentStatusLayout and the variant selector each provide their own main-content target.

When saving payment details or a Stripe payment step fails, CustomPaymentForm uses refuse() to focus the first invalid field or the payment error.

Company name, street address and city share single-line normalization before invoice validation and storage in both checkout profiles and standard checkout.
