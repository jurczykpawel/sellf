---
title: Custom checkout
description: Collect buyer, recipient, phone and participant details for one-time purchases.
---

A checkout profile controls the data collected for a product. Open the product editor,
choose **Checkout details**, and enable **Custom checkout for this product**.
Products without a profile keep their existing checkout and webhook format.

At card checkout, signed-in buyers see their account email even if the checkout link contains another address. To pay with a different address, select **Change account**. Guests can edit the email field.

## Modules

- **Buyer:** allow people, organizations, or both. An organization fills in the same invoice
  section as the ordinary checkout: one "NIP or EU VAT number" field (the number sets the
  company country, a Polish NIP fetches the company from GUS), or "I have no NIP or the company
  is outside the EU" with a country choice; the address always uses separate fields.
- **Recipient:** an organization buyer can name a different recipient — an institution with
  a Polish NIP (for example a school) — inside the same invoice section. Leave it off when the
  buyer is also the recipient.
- **Phone:** optional or required; stored in international E.164 format (for example `+48500100200`).
- **Quantity:** set minimum and maximum seats (1–100). Choose a hidden fixed minimum,
  a checkout selector, or a product-page selector.
- **Participants:** requires Quantity. Collect one first name, last name and unique email per
  seat. Optional participants may be left entirely empty. At one seat, buyer prefill is available.

Embedded checkout sells one unit and does not collect profile modules. For paid events, the embed directs buyers to the full checkout on the product page to select a session and reserve a seat. Buyer, phone and recipient modules remain compatible; completed orders mark missing required details with `details_missing`. A quantity module is compatible when its range includes 1 in `checkout` mode, when `hidden` fixes the quantity at 1 (`min=1`, even with a larger `max`), or when `product_page` has `min=max=1`. Participants, a choice of other quantities on the product page, a minimum above 1, and invalid profiles require the product checkout. The API returns `422 STANDARD_CHECKOUT_REQUIRED` with `productUrl`; the loader shows a clickable product-page link and the refusal is saved in the embed log.

Disable embed explicitly before saving a blocking profile; the product form reports the conflict without changing your settings. The snippet dialog offers profile settings instead of code. The profile editor warns when embed is enabled or previously used, showing its latest recorded origin and date to administrators only.

For products priced at zero without event mode, subscriptions or custom pricing, embedded free access follows the standard free form: neither collects profile modules or requires them before access. Profiles therefore do not block this free access. Zero-base-price products routed through the payment form (such as events) retain the quantity and participant restrictions. Server-side quantity limits still apply when preparing a paid checkout, including a 100% coupon.

Profiles support the default checkout template and one-time products. Subscriptions, tips,
pay-what-you-want products, bundles and OTO are unsupported. Products issuing licenses cannot
use quantities above one. Invalid combinations are rejected when saving.

## Free products, pay what you want and order add-ons

Buyers can switch from **Free** to a paid amount, remove a full-discount code or switch from a free event date to a paid one. The card form reopens without a page refresh and keeps the email address entered on the free form.

### Add-on countdown

An add-on with a bump price below the product price can have a countdown. It starts when the buyer first sees the add-on; reloading the page or coming back does not restart it. At zero the countdown disappears and the add-on costs the regular price, also for bank transfers. A payment already started keeps the price it showed. Without a bump price there is no countdown. There is no login to tie the time to, so a buyer who clears browser data (or uses another browser) may see a new countdown.

### Waitlist outside the sale window

An active product with the waitlist enabled shows “coming soon” before **Available from** and “offer expired” after **Available until**, each with the signup form, on its product and checkout pages. It cannot be bought then and stays out of the store, search, sitemap and public API.

A product is free when it is not an event and either costs 0 without custom pricing, or is pay-what-you-want
with a minimum of 0. Only such products can be claimed without payment: on the product page, by a PlayerStack
lead form (price 0) and in embedded checkout (price 0). A fixed-amount coupon gives a product free when it covers
both the price and the minimum.

- A pay-what-you-want product is never sold below its minimum (without one: the smallest card payment of the
  currency), also when the request carries no amount. A tip jar with price 0 and minimum 5 sells from 5.
- Embedded checkout does not sell events or a pay-what-you-want product whose price is below the minimum. It
  answers `422 STANDARD_CHECKOUT_REQUIRED` with the product page address.
- An add-on without a special price costs the higher of its price and minimum. A special price you type,
  including 0, is used as it is.
- Visitors see an add-on only while both products are active, not archived and inside their sale window.
- A link from an e-mail gives new free access only with the request saved by the free form. A visitor who opens
  the address without it lands on the product page and claims there. A redirect product gives its address only
  while access is active.
- A product with required form fields is claimed only after they are filled. An account can try 20 coupon codes
  an hour on free claims.

## Tip jar: the supporters list

The tip jar template shows the last supporters with the amount and the day of the payment. The
checkout has a box, unchecked by default: **Show my first name in the supporters list**. Without
it, the supporter appears under a neutral nickname. Payments made before this box existed are
shown under a nickname too. The counter above the list counts people: several payments from one email
address count once. The message hint of a new tip jar reads in the page language; a hint you changed stays.

## What the buyer sees at checkout

- **Translated product name.** If the product has a translation for the buyer's language, the checkout page, the page after payment, the Stripe payment line and the purchase mails use it (embedded checkout: when the snippet sets a language). Orders, invoices, webhooks and analytics events keep the base name. A Stripe-generated invoice follows the payment line.
- **100% coupon.** The price is struck through and zero stands next to it.
- **Lowest price from 30 days** also shows next to a sale on the variant selection page.
- **Bundle savings** count only components priced in the bundle's currency.
- **Signed out in another tab.** Coming back to a checkout or product page reloads it as a guest; a payment on its way is not interrupted.

## Company lookup

Set the GUS key once in **Settings → Integrations**. With the integration enabled,
a valid Polish buyer NIP triggers company lookup in both ordinary and profile checkouts.
Without a key, buyers can enter details manually without a configuration error.
The same rules and messages apply to online payment and to a bank transfer order in a
profile checkout.
There is no product GUS switch. Legacy `buyer.gus` values in saved profiles are ignored
and removed by the database upgrade. Omit this field when writing profiles through
API v1 or MCP: it is rejected like other unknown profile fields.

## Example: five training seats

A municipality buys five seats for a school. Configure Buyer (organization), Recipient,
required Phone, Quantity (1–20) and required Participants. The municipality is the **buyer**
and provides its billing address and tax ID. The school is the **recipient** and supplies
its own address and tax ID. The contact provides a phone number and details for five participants.
All names in this example are fictional.

An admin opens **Payments → transaction details → Checkout data** to read the saved buyer,
recipient, phone, quantity and participant table. Additional custom field answers appear in
this section too. An incomplete-details warning means required checkout data was not collected;
the completed payment still grants access.

## Purchase webhook

For a product with a profile, `purchase.completed` adds `orderDetails` with stable keys:
`buyer`, `recipient`, `phone`, `participants`, `quantity`. Missing modules are `null`.
The objects preserve the stored module format: `buyer` has `v: 1`, `type`, name/company,
`nip`, `address`, `postal_code`, `city`, `country` and optional email; `recipient` has `v: 1`,
`differs` and company/address fields. Phone and quantity use `{ "v": 1, "value": ... }`;
participants use `{ "v": 1, "people": [{ "first_name": "Anna", "last_name": "Example", "email": "anna@example.com" }] }`.

For an organization, `invoice` uses the saved buyer: `needsInvoice`, `nip`, `companyName`,
`address`, `city`, `postalCode`, `country`. A different recipient is included as
`invoice.recipient` in its stored snake_case module format. Personal purchases without an
invoice request omit `invoice`. Products without a profile do not receive `orderDetails`
and retain their existing invoice format, plus `invoice.recipient` when the shop collects a recipient ([Webhooks](/webhooks/)). Existing `customFields` continue to carry resolved answers.

See [Webhooks](/webhooks/) for endpoint configuration and delivery settings.

## Changes during Stripe payment

For an eligible open on-site Stripe Checkout Session, changing the cart updates its items in the same session. Changes to language, return URL or buyer email require a replacement session. Sellf records cart versions and fulfills the version Stripe actually charged, including its saved prices and entitlements. This does not add a multi-product shopping cart.

If the connection drops after the buyer clicks **Pay**, checkout checks the original payment. It also checks when the buyer refreshes the page or returns from the bank. While **Checking your payment** is visible, leave the page open. If the bank still needs approval, the buyer can approve the payment in the bank’s app or choose **Start over**.

A signed-in buyer pays for one order of a product at a time. If they open its checkout on another device or in another browser while a payment waits for the bank, checkout shows **Checking your payment** there too. A payment form they only opened and left is closed when they open a new one. An event seat, a coupon use or a promotional unit held by that form stays with the same buyer. If two checkouts open at the same moment, the newer one stays payable. The other says the payment session has expired, and one click opens a new checkout. While buyers remain signed out, checkout recognizes them only in the browser they started in. Subscriptions are not checked across devices.

If you start as a guest and sign in on another device, Sellf also checks your guest payment for the same product when the order already contains your account’s confirmed email address. If the bank is waiting for approval, approve the payment on the first device or choose **Start over** on the second. Checkout then waits for Stripe to close the first attempt.

In standard checkout, Sellf checks again when you click **Pay**. This also covers a guest payment that started after you opened the form on your account. While the guest order is unpaid, your account sees only the payment status.

For a seat, coupon or promotional price, Sellf first checks the reservation in the current tab. If there is none, it checks the newest checkout on your account before any guest checkout.

When the buyer returns to the tab, checkout checks the payment again. After 90 seconds, checkout asks Stripe to close the attempt only if a fresh check shows that the bank still needs approval. Retrying with the same cart after a temporary error does not cancel that approval.

While the bank waits for approval, changing the cart or choosing **Start over** asks Stripe to cancel the attempt at once. Checkout shows a message while cancellation is in progress. The buyer can pay again once Stripe confirms closure. If the bank is already processing the payment, checkout waits for the result. If the bank refuses it, the form returns with a message that the payment did not go through and nothing was charged.

Checkout recognises an earlier attempt by what the browser remembers: the standard checkout remembers it in the same tab, Managed Payments in the same browser. When a guest signs in, checkout first checks the attempt remembered for this account and product, then the guest’s. Before a bank transfer order, Sellf also checks pending card payments for this product, including guest payments saved with the account’s confirmed email address. Switching accounts leaves the previous buyer’s bank approval in place.

If the first subscription payment fails, checkout checks for a successful retry before ending the subscription and voiding its open invoice. This stops Stripe from collecting that invoice after the buyer starts over.

Once the bank is processing a payment, even a 100% discount won’t open another payment or grant free access. The buyer sees the confirmation page after success. After a failed payment, including a subscription payment, checkout shows the reason when available and lets the buyer continue with the current cart.

Applying or removing a discount code also keeps the same eligible session and the card details already entered. Sellf applies its codes to the item prices, rather than changing Stripe discounts. While the code is being checked or the cart is being updated, the payment button and card fields are temporarily unavailable. After the buyer submits payment, cart controls stay disabled until confirmation finishes; the cart is checked again immediately before confirmation. Server updates share a 15-second request budget, shorter than Stripe’s 20-second `runServerUpdate` timeout. The payment form stays mounted and refreshes through Stripe's `runServerUpdate`. Session reuse applies to one-time, non-event payments with at least two minutes left; other checkouts may require a new session.

Automatically selected coupons retain their verified product scope. An OTO discount limited to the main product leaves selected order bumps at their own prices. Coupons are selected automatically only for a signed-in buyer whose account address is on the coupon's list of buyer addresses. A guest gets no automatic coupon, whatever address they type: they enter the code they received, and checkout checks it against the address they pay with. A slower lookup cannot replace a coupon already selected by the buyer or verified for an OTO offer. Automatic coupon confirmations include the applied code.

When the embedded checkout collects the buyer's email only inside Stripe, a coupon's limit per person (and its other rules) can be checked only after the payment. Sellf never drops such a paid order: it is saved at the price the buyer paid, the coupon is not counted, and **Payments** lists it among paid payments waiting for your decision (reason "Coupon not counted", with a link to the order, where you can refund it). To have the limit checked before payment, pass the buyer's email to the embed (`data-email`).

If the buyer’s email address is known when the form opens, Sellf still reserves the discount code for that address for 15 minutes. The reservation lasts the full 15 minutes even if the payment session expires sooner.

Since 2026.12.6, Sellf saves a pending order when the embedded payment form opens. After payment, Sellf completes the order at the prices saved when the form opened. If the session expires without payment, the order becomes abandoned. These attempts now appear in the [abandoned checkout funnel](/configuration/#abandoned-checkout-funnel) and trigger the `order.abandoned` webhook (`customer.email` is `null` if the buyer provided no address). Sellf itself sends no reminder emails. The update leaves sessions already in progress unchanged.

The same applies when the product changes while the buyer is paying: the promotion ends or the price changes, an order bump is deleted, the product currency changes, or the Pay What You Want minimum is raised. When the buyer paid at least the current price (or exactly the promotional price of a promotion that has since ended), Sellf saves the order at the amount Stripe charged, grants access to the product (and to the order bumps that still exist), and lists the payment in **Payments** with the reason ("Price changed during payment", "Order bump removed during payment") and a link to the order, where you can keep it or refund it. When the buyer paid less than the price for any other reason, below the new minimum ("Amount below the new minimum") or in another currency ("Product currency changed during payment"), nothing is granted automatically: the payment is listed without an order and Stripe is told it was received, so Stripe does not resend it: the decision is yours. Refund it in Stripe (a full refund removes it from the list) or grant access manually. A dispute the buyer opens on such a payment is acknowledged too, after Sellf records it on the listed payment: the list shows the dispute (status, amount, reason, date), keeps the payment while the dispute is open (even after a refund) and lets you mark it as decided only once the dispute closes in Stripe; if the order is completed later, the recorded dispute is applied to it then. If the order is completed later anyway (for example, you restored the price and resent the event from Stripe), the listed payment gets the order link. A saved order that does not match what Stripe charged ("Order details do not match") is completed when the charge is not lower than the order, otherwise it is listed without access. This applies only to payments created by this Sellf installation; each payment is listed once, however many times Stripe resends it. Once you have decided (kept the order, refunded it or granted access), **Mark as decided** removes the payment from the list; the record keeps who decided and when.

Cart changes made while the card fields are loading wait for the payment form to become ready. Payment becomes available after the updated total has synchronized, keeping the entered card details.

A server-confirmed receipt follows the configured success URL even if the browser's session check is temporarily unavailable.

## What the order records

- The participant list and the quantity follow the cart that was paid. When the quantity changes after the list was saved and the buyer pays without saving it again, the order records the paid quantity and no list; an order with participants added later asks for that many people.
- A participant gets an order add-on for the period the add-on was sold for, like the buyer.
- A payment confirmed at Stripe without **Pay** on the shop's checkout still grants access. The order details then show **Paid without submitting the form: no terms acceptance or required answers**, and `missing_modules` contains `form`. Embedded checkout, subscriptions, bank transfers, imported orders and orders placed before 2026.12.6 are never flagged.
- Answers to custom fields can be changed only while the order is unpaid.

## Limited coupons and limited sale prices

A sale price must be lower than the regular price. The product editor and the API refuse a save with an equal or higher one; to lower the regular price to the sale price, remove the sale price in the same save.

A coupon with a use limit and a sale price with a unit limit are held by one payment session when the buyer clicks **Pay**. Opening a checkout only checks them. Managed Payments and the embedded checkout have no such step, so they hold them when the Stripe session opens. A session with a coupon that has a total limit, or with a limited sale price, stays payable for up to 60 minutes from its creation, and its hold lasts as long. A coupon with only a per-person limit leaves the session as it is (typed card details stay) and is held for up to 60 minutes; a later payment counts the person's uses again, and one above the limit waits for your decision in **Payments**. Closing the session, removing the coupon or a completed payment frees the hold at once. One network can hold at most five uses of a coupon with a total limit at a time. A buyer's own hold never counts against them when they change the cart of the same checkout, or when the page comes back in the same tab after leaving during a payment. In another browser, a signed-out buyer whose hold used up the limit waits until it ends (up to 60 minutes). When a signed-in buyer orders by [bank transfer](/bank-transfers/), checkout can apply one reservation from their account to that order. When the embedded checkout opens again for the same e-mail, network and product, the earlier payment session is expired and its hold moves to the new one; a session that is already paid keeps its hold, and an opening without an e-mail takes nothing over.

If the page still shows an old price, the checkout shows a notice and updates the total and **Pay** button to match the order. The previous promotion and its counter disappear when the sale ends. A sale that ends by date while the checkout is open keeps the order amount on screen, without a notice. For a bank transfer, if the product price changes, the buyer sees the new total and must submit the order again.

A buyer who asks for more units than are left at the sale price sees how many are left. When none are left, the checkout shows the regular price before payment. If another buyer bought the last unit while the checkout was open, **Pay** stops before charging the card. The buyer can review the new total and click **Pay** again. Unpaid bank transfers count as taken units until they are paid or cancelled. When a coupon is used up, the buyer is told before paying. A payment confirmed directly in Stripe without a hold, after the limit ran out, gives no access and waits for your decision in **Payments**.

The sale counter counts only units sold at the sale price (the order's saved price in the product currency; a coupon applies on top), so a purchase at the regular price does not use the limit; a bank transfer paid after you changed the sale price is not counted. A full refund returns the order's units to the sale limit: with a limit of 50, all 50 sold and two full refunds, the counter shows 48 and two more buyers get the sale price. A failed refund that restores the order takes the units again. A partial refund and a dispute leave the counter as it is. **Reset counter** starts a new pool: refunds of orders sold before the reset do not change it. Orders paid before version 2026.12.7 carry no record of the units, so refunding them leaves the counter unchanged.

After five rejected attempts for one code, or 30 rejected codes in an hour from one network, the checkout stops checking codes for that visitor for a while. Every rejected code gets the same answer.

## Checkout recovery and validation

While checkout initializes, its disabled button is accompanied by a loading message. If payment methods cannot be loaded, the disabled payment button is accompanied by a message asking the buyer to refresh the page. Missing required terms consent shows a persistent message, and the browser focuses the first invalid control. Accepting the terms clears that message.

The server returns the remaining session lifetime in seconds. The page counts from receipt of the response, independently of the buyer’s system clock; an API `409 checkout_session_expired` response is authoritative. Local expiry does not interrupt an ongoing payment authentication such as 3DS.

An expired payment session shows **Your payment session has expired** and **Start a new checkout**, instead of inviting the buyer to retry saving details. The new checkout checks current availability and prices again; an event seat is reserved again only if still available. The page keeps buyer details, including the company, tax ID, address and invoice recipient, but the new Stripe form needs payment details again.

Email format and length errors appear beside the email field in the page language. An email address can have at most 254 characters. Correcting the field clears its error. Checkout checks the address when it saves the order details, before the payment is confirmed: an invalid or too long address returns HTTP 400 with `code: "invalid_email"` and `detail` (`INVALID_EMAIL_FORMAT` or `EMAIL_TOO_LONG`), which selects the localized message beside the field; a disposable address returns `detail: "DISPOSABLE_EMAIL"` and the message **Disposable email addresses are not allowed**. This check has no per-address limit, so paying again on the same page (for example with another card after a decline) is never blocked by it. The public `POST /api/validate-email` endpoint (HTTP 400 with `error.code: "VALIDATION_ERROR"` and the same `error.detail` for format errors, hourly limit per address) does not take part in checkout, so its limit never stops a payment.

When a payment made on the bank's page (for example Przelewy24 or Bancontact) is refused or canceled there, the buyer returns to **Payment Failed** with **Try Again**, which opens the product page and the checkout again. While Stripe has not settled the payment yet, the page shows **Processing Payment** and checks the result by itself.

After a full refund, reopening the original payment-status link shows **Payment refunded**. Verification returns the terminal `payment_status: "refunded"` state without another fulfillment or access grant. It does not report a payment-processing failure or ask the buyer to check order details.

A partial refund preserves the completed-payment verification path and any remaining access. An open payment dispute shows **Payment disputed**, returns `payment_status: "disputed"`, and grants no access or new fulfillment.

If the cart changes during payment preparation, Sellf stops before confirmation and asks the buyer to review the cart before trying again. If the bundle preview cannot be read, checkout stays available without the component preview or savings claim. Returning to the payment confirmation page after a partial refund preserves access according to the order, but does not generate a post-purchase offer coupon.

## Paused and archived products

Pausing a product keeps the buyer's purchase in **My products**, but stops access to its content, login wall and element gates. An authenticated owner, including one whose saved access has expired, receives HTTP 200 with `hasAccess: false` and `reason: "inactive"` from `/api/public/products/{slug}/access`; this response describes the saved purchase and does not grant access. The content endpoint returns HTTP 403. An inactive product without ownership remains unavailable. Archiving a product keeps existing buyers' content available while their access is valid. Buyers whose archived access has expired still see the expired-access page; `/access` returns HTTP 200 with `hasAccess: false` and `reason: "expired"`, and the content endpoint returns HTTP 403. For either paused or archived products, the login wall sends buyers with expired access to `/p/{slug}` without granting content access. Gate verification with a valid token also works without Sellf cookies after archiving; it still checks the buyer’s current entitlement.

Closing a sale window (`available_until`) ends regular sales. Buyers with valid access keep the product page, protected content, login wall and element gates. Anonymous visitors, buyers without access and expired grants cannot open the closed offer. Pausing and archiving retain the behavior described above.

In the product list, **Escape** closes the **More actions** menu and returns focus to its button, including when an action inside the menu has focus. If the product stays in the results when the list refreshes, focus stays on its button. If the product disappears from the results, the menu closes. Focus moves to the results area if it was on the menu or its button.

## Checking a gate token on your server

The login wall snippet hides the page in the visitor's browser; for downloads and paid files, use element gating, which your server can verify.

Your server sends the visitor's gate token to `POST /api/loginwall/verify` and acts only on `{"access": true}`. Send the address of the page that shows the gate in the `origin` field (for example `{"product": "slug", "origin": "https://your-site.example"}`): a token issued for another page is then refused. The browser check does this on its own. The limit is 120 checks a minute for each signed-in buyer, so one server can ask for all its buyers. Requests without a valid signed-in token share 120 a minute for each network. A `429` answer means the check was not made: answer your visitor with `503` ("try again in a moment"), not with a refusal. The examples in the gate snippet window do this; update a copy made earlier.

## Renewing expired access

A signed-in buyer can pay for another period after their access expires. For example, a course costs PLN 79 for 30 days and renewal costs PLN 49 for 14 days. The buyer gets all 14 days from the moment Sellf grants access, even if they waited a month. Set `renewal_after_sale` to allow renewal after the regular sale ends. A free recording can have a paid renewal price once free access is no longer available.

Use the shop's Stripe checkout for one unit in the product currency. Leave out coupons, add-ons, custom amounts and `repurchase`. A renewal counts toward the promotion limit only when it has no renewal price of its own and takes the price of a running promotion. A renewal with its own price leaves the limit alone, even if both amounts are equal. The license key keeps its own term.

For a custom checkout, send the offer the buyer saw along with `productId` to `POST /api/create-payment-intent`.

```json
{"renewal":{"shown_unit_price":49,"currency":"PLN","shown_days":14,"access_version":7}}
```

- On 401, ask the buyer to sign in. On 403 `renewal_unavailable`, check `reason`. For `free_available`, offer free access. For `payment_pending`, wait for the bank transfer to clear.
- On 409 `renewal_changed`, show the new `offer` and ask the buyer to confirm it. On 409 `renewal_pending`, return to the existing payment.
- If you no longer have the checkout tab, send `{"productId":"…","expireOnly":true,"renewal":true}` to the same endpoint while signed in. It checks your last unpaid renewal and closes it if it can. On 200, start again. On 409, read `code`: `CHECKOUT_PAYMENT_PENDING` means the bank is still processing the payment, so wait; `CHECKOUT_PAYMENT_ACTION` means the bank needs your approval, so approve it or repeat the request with `"cancelAction":true`; `CHECKOUT_PAYMENT_PAID` means the payment went through, so check the access. A payment the bank is processing can hold the renewal for up to 30 days.
- After payment, changes to the product leave the agreed term intact. If the access was revoked, changed or placed in dispute during payment, check the payment in the reconciliation list. Sellf withholds the new period. A full refund of that payment releases the order, and the buyer can try again if the expired access still qualifies. A full refund of a granted renewal removes only that period.

## Access from several purchases

A full refund removes only the entitlement from that order. The buyer keeps the product while another qualifying purchase, paid bank transfer, bundle, order bump or active subscription still grants it. Refunding the last qualifying order removes the corresponding access.

A bundle bought as an order bump gives the buyer its components, like a bundle bought as the main product, whether the buyer was signed in at checkout or claims the order later as a guest. The order records the bundle's components as they were when the order was completed (paid, or placed for a bank transfer with access on placement): a guest who registers later or a transfer paid later receives exactly those, components added to the bundle afterwards are not part of that order, and a full refund of the order also removes those components (unless another purchase still grants them). The add-on's access duration override applies to the bundle itself; each component keeps its own access duration, as with a bundle bought as the main product. A product the order grants through more than one of its items, such as a component contained in both the main bundle and the add-on bundle, or the main product itself contained in the add-on bundle, is granted once per order, so its term after the purchase and after access restored when a refund fails is the same. For orders placed before 2026.12.1, the add-on bundle's composition is recorded as it was at the time of the update.

Orders in `disputed` status, including a lost dispute, do not retain access after another order is refunded. Refunding or cancelling a group order ends the add-ons its participants received from it; a participant who also bought the add-on in an order of their own keeps it until that order's own deadline.

A dispute of one order suspends only the access that payment gave. On the product page the buyer then sees **Access paused until the payment is resolved**, without a purchase button; the page offers the product again only once the access has really ended. A product, order bump or bundle component the buyer also holds through another paid order, an administrator grant, a free claim, a subscription or another bundle stays active until that source's own deadline, whether the buyer bought as a signed-in user or as a guest (claimed or not). The disputed order's licenses are revoked; licenses of the other orders keep working. A lost dispute changes nothing further. A bank inquiry works the same way: it suspends the access while it is open, and when Stripe closes it without a chargeback (**inquiry closed**), the order, the access with its original end and the licenses return as after a won dispute. Refunding the other order while the dispute is open suspends the access until the dispute is decided; a won dispute then restores the disputed purchase's period. When both orders are disputed, the access is suspended until one of the disputes is won, whichever is decided first; a won dispute restores its order's period and the order's license, and the access ends only when both disputes are lost. When both disputes are won, in either order, the access returns to the sum of both orders' periods (two 30-day orders: 60 days); a won and a lost dispute leave only the won order's period. Refunding a third order while both disputes are open does not change this: with three 30-day orders, two disputed and the third refunded, two won disputes give back 60 days and a won and a lost one 30 days, whatever the order of the disputes, the refund and the outcomes. After every refund and dispute event Sellf computes the deadline anew from what still stands, so purchases made while a dispute is open count like any other: with one 30-day order disputed and three more bought during the dispute, refunding one of them leaves 60 days, a won dispute 90 and a lost one 60; a purchase without an end bought during the dispute keeps the access unlimited.

For time-limited products, another order retains access only until its own period ends. After a full refund, the remaining paid orders keep the sum of their periods, each following the previous one (from its own start if the access had lapsed before it), or the latest unexpired deadline of another source when that is later; a remaining unlimited source keeps unlimited access. Three 30-day orders give 90 days; refunding any one of them leaves 60. A dispute of one of them with the other two standing also leaves 60 days, a lost dispute keeps 60 and a won dispute returns to 90; refunding another order while the dispute is open leaves the third order's 30 days, and a won dispute then gives back its own period on top of it (60 days). Each new order records its duration and grant start, including add-on overrides (zero means unlimited), bundle components and guest claims. Two 30-day grants still add up before a refund; refunding either leaves 30 days from the remaining grant's own start, without transferring the refunded extension. Active subscriptions keep their subscription-managed open access while their current period is valid; a cancelled subscription can retain its already-paid period. Administrator grants and manual deadline changes are independent entitlements: a refund never shortens them, including unlimited access. An administrator grant made before the purchases is one period of that sum: a 30-day grant and three 30-day orders give 120 days, and refunding one order leaves 90. Revoking access ends it with every order in it: when the access is given again, orders bought before the revocation no longer count (access revoked, granted again for 20 days, then a 30-day purchase and its refund: 20 days). A deadline the administrator sets after the purchases already covers them, so a refund or dispute of those purchases neither shortens nor extends it; the same holds for grants and deadlines saved before 2026.12.2 (see below). A purchase made afterwards can extend access, but refunding it removes only that purchased extension. Repeated or delayed refund notifications preserve subsequent manual changes. An order-independent free grant records only the days it adds, separately from any paid period already on the access row. Refunding the paid order retains those free days until their own deadline. A free claim that leaves existing access unchanged adds no new period. A finite free grant onto a paid unlimited deadline adds no days; an explicit unlimited free grant remains an independent entitlement. A later purchase does not move the start of that free period. Editing an active bundle's deadline does not restart its component's free period. An open dispute retains the grant identity across refunds, including when another paid period stays active; a later win restores the remaining disputed period without the refunded extension. Manual deadline or duration changes made after the refund take precedence over that restoration. During the 2026.12.0 upgrade, Sellf saves the existing access deadline on older qualifying orders that lack grant terms, including bundle components, components of bundles sold as add-ons and claimed guest orders. Rows owned by another placement transfer or a subscription do not contribute their deadline to older one-time orders. The current product duration is never used to discard a known legacy deadline: it does not prove the original purchase terms. Later product-duration changes do not shorten that known period during another order's refund. Historical contributions to a combined deadline cannot be separated reliably, so the 2026.12.0 upgrade saved the known deadline on each matching older order. The 2026.12.2 upgrade treats every order bought before it as that order's own period, as saved, so all orders add up like new ones (three 30-day orders, one refunded after the upgrade: 60 days; two older orders that each saved a 60-day deadline count 60 days each, 120 in total). Independent grants and deadlines saved by 2026.12.0 and 2026.12.1 that set the whole access deadline (a deadline changed by hand, a new manual, free or unknown-source access) become an administrator's deadline: a refund or dispute of an order bought before that deadline was set leaves it as it is, and every order bought later adds its period after it, also one bought on 2026.12.0 or 2026.12.1 (a deadline shortened to 10 days on 2026.12.1, then a refund of an order bought before it: 10 days; a 30-day purchase after the deadline, still on 2026.12.1: 40 days, and its refund after the upgrade: 10 again; a 30-day grant on 2026.12.1 and a 30-day order bought after it: 60 days, and a won dispute of that order keeps 60). A grant without an order that only added its period to live access (a free or bundle claim, a 100% coupon with an order bump) stays an added period, so it covers no order bought before it (a 30-day order, then a free claim that added 30 days: 60 days; a 30-day purchase refunded after the upgrade: 60; a won dispute of the first order: 60; its refund: 30). The upgrade tells these orders and grants apart by the access history Sellf records and keeps for 365 days. Where that record is no longer kept (an instance upgraded more than a year after it installed 2026.12.0, or after the history was cleaned by hand), it cannot tell which orders a deadline covered, so in the buyer's favour every order adds its period after it (a 30-day order, then a deadline shortened to 10 days, history gone: a purchase refunded after the upgrade leaves 40 days, not 10). When one 2026.12.0 write joined an administrator's deadline with a period added later and an order lay between them, the added period counts from the start of the deadline after the upgrade, so the buyer can keep more days (a 30-day order, a deadline set by hand to 30 days, a second 30-day order, then a free claim that added 30 days: a refund of the second order leaves 90 days, not 60). The upgrade itself changes no access deadline. Access brought over by a history import counts the same way: an imported order's access is that order's own period and access imported without an order is an added period, so a later purchase and its refund or dispute change only that purchase's period (an imported 30-day order, a 30-day purchase refunded: 30 days; imported access without an end stays without an end). A refund that Stripe later fails gives the order its period back in the same sum (two 30-day orders, a failed refund of one: 60 days), and an administrator's deadline that covered the order stays as it was; a refund can therefore retain more time than an exact historical split would. Only orders without a matching access record use the claim/payment/placement date and available product or add-on duration as a fallback. Older placement transfers whose original effect can no longer be reconstructed after a later purchase got the known deadline as their term, counted as their own period since 2026.12.2. Placement attempts that grant no access record no period. During the upgrade, an older unpaid transfer does not inherit access last granted before placement unless that access is linked to the transfer. Unknown-source rows currently owned by a subscription or placement transfer follow that source instead of becoming independent grants.

Video loading and unavailable messages follow the buyer view language (English or Polish).

Cancelling an unpaid bank transfer with access granted on placement removes that order's period even if a later purchase extended the same product. Refunding a subscription invoice ends that subscription's rights while preserving separately purchased periods and administrator grants.

Subscription receipt verification uses the saved invoice payment and current entitlement. A full refund shows **Payment refunded** with `access_granted: false`; cancellation without a refund keeps the paid period. When returning from checkout in another signed-in account, the page explains that the purchase belongs to a different account and offers **Sign out and continue**, without revealing the buyer email. Verification still returns HTTP 403 for the other account.

Legacy `payment_intent` return links also use the recorded status for full refunds and disputes. A completed guest purchase can still be claimed when the buyer returns signed in with the email used at checkout.

Mixed-product element gates resolve each requested slug separately when at least one product is visible to the caller and the visible products belong to one seller. Unavailable slugs receive no access without blocking valid ownership of another product. A request with no visible products remains unavailable. All returned states require the seller’s allowed origin.

Catalogue searches accept at most 100 Unicode characters after trimming and NFC normalization; longer input shows an error beside the search field. In standard checkout without a profile, the name field accepts at most 200 UTF-16 code units after trimming. Longer names show a field error and block payment. Pasting or importing a participant list immediately revalidates the participant fields when participant errors are already displayed. Partial imports before the first submission do not introduce errors or move focus.

The refund request dialog supports keyboard focus containment, Escape to close, and focus return to its opening button.

## Removing access from a subscriber

In **Users → Manage access**, **Remove** on a product the person still pays for by subscription asks **Stop the payments too?** first. A subscription still charges while it is in a trial, active, past due, unpaid or paused and no end is scheduled.

- **Stop payments and remove access** cancels every such subscription of this person to this product in Stripe at once, without a refund or proration, then removes the access. A trial ends without a charge. If Stripe does not answer, the access stays and you can try again.
- **Remove access only** removes the access; Stripe keeps charging.

**Also revoke the license** works as usual. When you leave it unticked and stop the payments, a subscription license runs to the end of the paid period. Access that comes from a bundle bought as a subscription is removed with one click: the payments belong to the bundle's own entry. The [API](/api/) removes access only.

## Cart updates before payment

While a cart update is running or queued, the Pay button is disabled and checkout explains that the total is being updated. This also applies when a buyer changes a quantity and immediately returns to its previous value. If the server detects a changed quantity at submission, checkout asks the buyer to review the cart before paying again.

Expiring the previous session also has a 15-second timeout. If expiration stalls or fails, the form shows the session-creation error and ends the queue wait; payment remains unavailable under the existing cart-update error handling. Cleanup after leaving the page does not display an error.

If none of the requested element-gate products is visible to the visitor, the gate shows a generic error page with a link back to the shop. Unknown and unavailable products use the same page. It does not redirect to an unverified destination; successful handoffs still require an allowed origin and a signed token.

## Consent to immediate delivery

In the product form, step with checkout fields, switch on **Require consent to immediate delivery** and write the text in Polish and English (up to 1000 characters each). It is off by default. The same settings exist in API v1 and MCP (`delivery_consent_required`, `delivery_consent_text_pl`, `delivery_consent_text_en`). Agree the wording and the way you use it with a lawyer.

- The checkout shows an empty, required box under the terms, for card and bank transfer, also to signed-in buyers and for subscriptions. Products with the same text share one box; a bundle follows its own setting. Changing the cart or the text empties the box.
- The order keeps what the buyer saw, its version, language, date and products. Later product changes do not alter it. You see it in the order details, in API v1 payments (`delivery_consent`) and in `purchase.completed` (`order.deliveryConsent`).
- The buyer gets a confirmation by email once per order, also when buyer emails are off. After upgrading, install the new `confirmation.html` and `magic-link.html` templates in Supabase, otherwise the mail has no consent block.
- There is no box for free products and Managed Payments. The embedded checkout cannot show it, so such a product is sold through its product page.
