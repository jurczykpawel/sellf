---
title: "Foreign sales"
description: "Let buyers abroad see prices and pay in their own currency: switching it on, margin, price endings and what stays in the product currency."
---

A product keeps one price in one currency. With foreign sales on, Sellf converts that price for the buyer and opens the payment in the buyer's currency, so the price, the **Pay** button and the charge are the same number.

## Switch it on

Open **Settings → Payments → Foreign sales**, choose **Sellf conversion** and tick the currencies you accept. A new shop starts with **Off**: everyone pays in the product currency.

| Setting | What it does |
|---|---|
| **Exchange rate margin (%)** | Added to the market rate, 0–10%. The default 2% is intended to cover the fee Stripe usually charges for currency conversion. |
| **Keep price endings** | Prices that end in .99 or are whole amounts are rounded up to the same ending. When that would add more than 5%, the exact price is used. |
| **Buyer currencies** | The currencies a buyer may choose. A currency without a rate from the last 144 hours is not offered. |

Example at 1 PLN = €0.2298 including the margin: PLN 99.99 becomes €22.99, a regular price of PLN 119.99 becomes €27.99 and a PLN 30 add-on becomes €7.00. A 10% coupon is then taken from €29.99, so the buyer pays €26.99.

## What the buyer sees

- The country comes from the `cf-ipcountry` header (Cloudflare) or `x-vercel-ip-country` (Vercel) and picks the currency. The page says why it shows euros and how to change it. Without either header the page shows the product currency, and the buyer can still choose another one.
- The **Currency** list next to the price holds the product currency and every enabled currency. After a switch the e-mail, add-ons, coupon and form fields stay; a custom amount is entered again.
- With Stripe Tax and a price without tax, the note under the order says that Stripe will add tax to the shown amount.
- The clicked choice is remembered in the `sellf_currency` cookie for 180 days. See [Cookie consent](/cookie-consent/#currency-choice-cookie).
- The rate is fixed when the order opens. A later change of the rate, the margin or the price endings does not change that order.
- If a currency stops being available, a new order returns to the product currency: the page says so and waits for another click on **Pay**. An order that is already open can still be paid in the chosen currency at its fixed rate. When the rates do not arrive within 4 seconds, the page sells in the product currency.

## What stays in the product currency

- Events, subscriptions, free products and products sold through [Managed Payments](/payment-mode/) (there Stripe handles the buyer currency).
- Paid [access renewals](/access-renewal/).
- Bank transfer. A buyer who sees euros gets a link back to the product currency.
- Prices on the shop home page, in the catalog and on variant pages (`/v/…`).
- The [embedded checkout](/custom-checkout/) on your own site.

## Coupons and custom amounts

A percentage coupon works on the converted prices. Only a 100% coupon gives the order for free; a lower one always leaves an amount to pay, at least the smallest amount Stripe accepts. An amount coupon is converted exactly, without price endings, and a coupon that covers the whole price in the product currency also covers it in the buyer's currency. The lowest custom amount is converted and rounded up to the smallest unit.

A very cheap product can fall below the smallest amount Stripe accepts in a currency. The buyer then pays in the product currency.

## After the payment

- **Value in the product currency.** The order keeps what the buyer paid and its value in the product currency: the paid amount divided by the rate fixed on the order. €22.99 at 0.2298162 is PLN 100.04. Tax that Stripe Tax adds to a net price is part of the paid amount, so it is part of the value too.
- **Order details.** The panel shows both amounts (€22.99 · PLN 100.04), the applied rate, the market rate with the margin, the rate source and its date. A refund is entered in the paid currency and shown in both. Partial refunds add up to the full value.
- **Revenue statistics** count a converted order in the product currency at the order's rate, so a later change of rates leaves past sales as they are.
- **Invoice.** It is issued in the paid currency. Fakturownia also converts the VAT to PLN at the NBP rate, taking its default rate date; ask your accountant whether that date fits your case. An invoicing service that cannot convert shows the reason on the order and issues nothing.
- **Integrations** get the values in [webhooks](/webhooks/#exchange-fields-of-a-converted-order) and the [API](/api/).

## Measuring sales

Page events (`view_item`, `begin_checkout`, `purchase`) carry the currency the buyer saw. For an order paid in a converted currency `purchase` reports the amount and currency of the order.
