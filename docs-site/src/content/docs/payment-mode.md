---
title: "Payment mode"
description: "Regular sale or Managed Payments: who issues the document, what it costs, how to switch it on and how to switch it off."
---

Every Sellf product has its own payment mode. There are two: **Regular sale** and Stripe's **Managed Payments**. A new shop sells the regular way, and nothing changes until you switch the second mode on yourself.

## The difference

Example: a course for PLN 500 gross, a buyer in Poland.

| | Regular sale | Managed Payments |
|---|---|---|
| Who sells to the buyer | your company | Stripe under the Link brand |
| Who issues the document | you (invoice, also automatic) | Link |
| Who settles sales tax | you | Stripe, in the countries the service covers |
| How a buyer in Poland pays | card, BLIK, Przelewy24, bank transfer | card |

You still deliver the course, and buyers still write to you about its content.

The countries where Stripe settles tax are listed in [Stripe's documentation](https://docs.stripe.com/payments/managed-payments/tax-compliance), with exceptions (for example domestic sales of businesses from Japan and Singapore). Elsewhere the duties can stay with you. Ask your accountant if in doubt.

## What it costs

Managed Payments is 3.5% of the gross amount, on top of the usual card fee. By [Stripe's price list for Poland](https://stripe.com/en-pl/managed-payments/pricing) of 25 December 2026, for a PLN 500 course and a standard European Economic Area card:

| Fee | Regular sale | Managed Payments |
|---|---:|---:|
| Card processing (1.5% + PLN 1) | PLN 8.50 | PLN 8.50 |
| Managed Payments (3.5%) | PLN 0 | PLN 17.50 |
| Total | PLN 8.50 | PLN 26.00 |

Your account may have other rates, and other cards cost more. With Managed Payments, Stripe also keeps back the tax it settles itself. In a regular sale you pay that tax to the tax office.

## Switch it on

1. In the Stripe Dashboard open the [Managed Payments settings](https://dashboard.stripe.com/settings/managed-payments) and activate the service. Stripe decides whether your account and business are eligible ([requirements](https://docs.stripe.com/payments/managed-payments/eligibility)). Check the test and the live account separately.
2. In Sellf open **Settings**, tab **Payments**. In the **Payment mode** section tick **Offer Managed Payments in this shop** and click **Save**. The shop owner (platform administrator) sees this section.
3. The same section sets the mode the form suggests for a new product. Existing products keep their mode.

## Set up a product

Open the product and choose **Managed Payments** under the price. Then say what the buyer gets: an online course, a downloadable course, an e-book, templates, software or another Stripe category. The price must be gross. The fees are calculated under the choice.

Stripe accepts only digital products delivered automatically. Consultations and other work you do in person are out.

Cart add-ons need the same mode as the product. An offer after the purchase (OTO) may use the other mode, because it is a separate order.

## What this mode does not cover

- subscriptions,
- events and bundles containing one,
- "pay what you want" products,
- net prices with VAT to be added,
- bank transfer and the quick payment link of a transfer order,
- BLIK and Przelewy24. A buyer in Poland pays by card.

When a product does not fit, the panel says why and what to change.

## On your own site (embedded checkout)

The [embedded checkout](/custom-checkout/) works in this mode too. It collects no fields or consents, so a product with a required field, a required phone number or terms to accept sends the buyer to the product page in the shop with one click.

## What the buyer sees

On the product page, guests enter their email before continuing to Stripe. If they sign in with that confirmed address, checkout recognizes their payment for the same product on another device too.

When the buyer returns to the tab, checkout checks the payment again. After 90 seconds, checkout requests cancellation only if the bank still needs approval. While the bank waits for approval, **Start over** or **Change the order** asks Stripe to cancel the attempt at once. **Change the order** works even if the browser couldn’t save the session. Checkout reopens after Stripe confirms closure. If checkout cannot verify the earlier payment, check its status before paying again. If the bank is already processing the payment, checkout waits for the result, shows confirmation on success and lets the buyer try again on failure.

- Before paying, a note that Link handles the payment and the sales document.
- The document in an e-mail from Link. Your shop sends the access to the course.
- A name starting with `LINK.COM*` on the card statement.
- A price in the currency Stripe picks. Sellf's currency conversion ([foreign sales](/foreign-sales/)) does not apply.

Stripe collects the data for the document. If the product's cart has a buyer data module, the order can show **Buyer: details missing** in the panel. You do not need to fill them in for Link's document, and Sellf does not ask the buyer for them.

## Refunds and disputes

- Refund as usual in Sellf or in the Stripe Dashboard. Buyers can also contact [Link support](https://support.link.com/topics/sold-through-link), and in certain cases Stripe itself refunds within 60 days of the purchase.
- A partial refund keeps the access, a full refund removes it.
- An open dispute suspends the access. If several disputes concern the same payment, suspended access and keys can return only after you win all of them. A lost dispute blocks restoration. Stripe may charge a dispute fee.
- In payment details, **Dispute** shows each dispute’s status and the disputed amount when recorded.

## Invoicing from other software

If you issue invoices with an automation fed by [webhooks](/webhooks/) or the [API](/api/), issue your own only when `documentIssuer` (`document_issuer` in the API) is `shop`. With `link`, Link issues the document. Sellf itself issues no Fakturownia invoice for such an order.

## Switch it off

In the **Payment mode** section untick **Offer Managed Payments in this shop** and save.

- Nobody can start a new payment in this mode. On the product page the buyer learns after clicking the payment button that payments are temporarily disabled. The embedded checkout says the product cannot be purchased right now.
- A payment started earlier can still be finished until its payment session expires. The order is saved and access is granted.
- Refunds and disputes of earlier orders are settled as before.
- Products keep their mode. The panel lists them next to the switch. To sell them again, switch the mode on or open the product and choose **Regular sale**.
