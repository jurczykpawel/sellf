---
title: "Sell to EU businesses: reverse charge explained"
keyword: "sell to EU businesses reverse charge"
description: "Sell to EU businesses with reverse charge: who pays the VAT, what the buyer types at checkout and how to set up Stripe Tax. With an example and a table."
topic: payments
cover:
  product: "Contract templates"
  price: "€50 net"
  field: "DE123456789"
  button: "Pay"
  result: "No VAT"
draft: true
---

When you sell to EU businesses, reverse charge usually applies: the buyer accounts for the VAT, so you charge the net price. You need their EU VAT number. Your checkout collects it, and in Stripe Tax mode Stripe removes VAT when the conditions are met.

<figure class="film">
<player-stack src="/assets/blog/sklep-z-ofertami-dla-zagranicy/film-en.mp4" poster="/assets/blog/sklep-z-ofertami-dla-zagranicy/film-en.webp" title="VAT for a German company in a Sellf store"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sklep-z-ofertami-dla-zagranicy/film-en.webp" src="/assets/blog/sklep-z-ofertami-dla-zagranicy/film-en.mp4"></video></noscript>
<figcaption>A template author turns on Stripe Tax, and an agency in Berlin buys without VAT. With made-up data.</figcaption>
</figure>

## Do you sell to EU businesses with reverse charge?

An example: Olivia sells contract templates for €50 net, from Poland. An agency in Berlin buys them. The agency ticks **I want a company invoice** and types its number in **NIP or EU VAT number**. The store checks the number in the EU database, VIES.

| Who buys | What they pay |
|---|---|
| Company from Poland | €50 and €11.50 VAT, €61.50 in total |
| German company, valid number | €50, no VAT |
| German company, wrong number | €50 and €9.50 VAT, €59.50 in total |
| Private person in Germany | €50 and €9.50 VAT, €59.50 in total |

A private buyer abroad pays their own country’s VAT once you pass the EU threshold, so Stripe needs your registration for that tax.

The store does not pass on a number that the database does not know, so VAT stays. When the database does not answer, the purchase goes on and the order gets a note.

Before your first sale abroad, make two test purchases in test mode: one as a company from your country and one as a company from another EU country. Check the amount the buyer sees and the amount on the order. If something does not add up, fix the settings in Stripe before anyone pays for real.

A German VAT number starts with DE, a French one with FR, a Greek one with EL. When the buyer leaves the letters out, the checkout adds them.

## How to set it up in Stripe and in your store

1. In Stripe, enter your business address.
2. Add the countries where you are registered for tax.
3. In [tax settings](https://dashboard.stripe.com/settings/tax) set the **Preset product tax code**, which says what you usually sell. Do it before you turn on Stripe Tax in your store, because without it the checkout cannot take payments.
4. In your store open **Settings → Payments**, and under **Tax & Checkout** choose **Stripe Tax**.

<figure><img src="/assets/blog/sklep-z-ofertami-dla-zagranicy/en/krok-1-tryb.webp" alt="Store settings with Stripe Tax mode selected" width="800" height="800" loading="lazy" class="phone"></figure>

From now on the rate set on a product no longer counts: Stripe decides about the tax. With a **Fixed Rate**, the store adds the same rate to a foreign company too and only records the VAT number.

<figure><img src="/assets/blog/sklep-z-ofertami-dla-zagranicy/en/krok-2-kasa.webp" alt="Checkout of the Berlin agency with a VAT number and company details" width="800" height="800" loading="lazy" class="phone"></figure>

The agency pays, and after the purchase Olivia sees the number under **Payments**, on the order.

<figure><img src="/assets/blog/sklep-z-ofertami-dla-zagranicy/en/krok-3-zamowienie.webp" alt="Payment details with the agency name and VAT number" width="800" height="800" loading="lazy" class="phone"></figure>

Stripe Tax starts at 0.5% of payments in countries where you are registered ([Stripe pricing](https://stripe.com/en-pl/tax/pricing), checked on 29 December 2026). The store collects and checks the number, and Stripe works out the tax. You file the return.

Ask your accountant what to put on the invoice. The reverse charge rules are described by the [European Commission](https://europa.eu/youreurope/business/finance-and-tax/vat/cross-border-vat/index_en.htm).

Selling to Polish companies? See [company lookup by VAT number](/en/blog/faktura-po-nipie/). Trading VAT-exempt? Read about the [exempt invoice](/en/blog/faktura-ze-zwolnieniem-z-vat/), and for bank transfers [invoice and transfer for companies](/en/blog/przelew-i-faktura-dla-firmy/). See also [what Sellf gives you free and in Pro](/en/#pricing).
