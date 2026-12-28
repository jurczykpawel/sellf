---
title: "Stripe vs Paddle: fees, VAT and who files it"
keyword: "stripe vs paddle"
description: "Stripe vs Paddle for selling software: the fees on a $25 sale, who handles sales tax, how Stripe Managed Payments compares and which one to pick."
topic: comparisons
cover:
  product: "Invoicing app"
  price: "$25"
  button: "Compare fees"
  result: "Stripe or Paddle"
draft: true
---

Stripe vs Paddle? If you handle your own sales tax and want the lower fee, pick your own Stripe account. If you sell software to many countries and want someone else to be the seller on the receipt and file the tax, pick Paddle or Stripe Managed Payments.

<figure class="film">
<player-stack src="/assets/blog/stripe-czy-paddle/film-en.mp4" poster="/assets/blog/stripe-czy-paddle/film-en.webp" title="Selling an app in Sellf on your own Stripe"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/stripe-czy-paddle/film-en.webp" src="/assets/blog/stripe-czy-paddle/film-en.mp4"></video></noscript>
<figcaption>An app purchase and the payment in the Sellf panel, with made-up data.</figcaption>
</figure>

## Stripe vs Paddle: who files the sales tax?

Stripe is a payment gateway: the money is yours and you are the seller. The Stripe Tax add-on calculates and collects the tax, but you file the return. Paddle works as a “merchant of record”: it is the seller on the receipt, so Paddle pays the tax, handles disputes and watches the rules in buyers’ countries. Ask your accountant how this lands in your books.

## What do you pay on a $25 sale?

Mark sells an invoicing app for $25 from a US Stripe account, and the buyer pays with a domestic card. Prices from the [Stripe pricing page](https://stripe.com/pricing), [Stripe Tax pricing](https://stripe.com/tax/pricing), [Managed Payments pricing](https://stripe.com/managed-payments/pricing) and the [Paddle pricing page](https://www.paddle.com/pricing), checked on 25 December 2026.

| Route | 1 sale | 10 | 50 | 200 |
|---|---|---|---|---|
| Your own Stripe (2.9% plus 30¢) | $1.03 | $10.25 | $51.25 | $205 |
| Stripe and Stripe Tax (0.5% more) | $1.15 | $11.50 | $57.50 | $230 |
| Stripe Managed Payments (3.5% more) | $1.90 | $19 | $95 | $380 |
| Paddle (5% plus 50¢) | $1.75 | $17.50 | $87.50 | $350 |

The table leaves out sales tax, currency conversion and server costs. At this price Paddle costs a little less than Managed Payments, and your own Stripe is cheapest. The gap between Paddle and your own Stripe is about 73¢ a sale. An example: if filing tax abroad costs you $40 a month, Paddle is cheaper up to 55 sales, and from 56 your own Stripe is.

## When your own Stripe fits

- You sell mostly at home and already have an accountant.
- You also sell things other than software, consulting for example. Paddle does not take services that are not part of a software product ([Paddle’s list](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle)).
- You want the lowest fee per sale and are fine watching the tax yourself.

## When Paddle fits

- You sell software to people in many countries and do not want to register for tax in each.
- You want someone else to take disputes and questions about payments.
- You sell subscriptions and do not want to build a checkout: Paddle gives you one to embed on your site.

Paddle pays out once a month, from a balance of $100, and in some countries adds a $15 SWIFT fee ([payout rules](https://www.paddle.com/help/manage/get-paid/when-and-how-do-i-get-paid)).

## A third option: Stripe Managed Payments

You can stay with Stripe and still hand off the tax. With Managed Payments, Stripe is the seller on the receipt, handles tax in supported countries and takes disputes. You pay 3.5% per transaction on top of the usual Stripe fee. It covers businesses in the US, Poland and other listed countries, after a review by Stripe, and digital products: software, e-books, media and online courses. It does not cover physical goods, services or live events ([eligibility](https://docs.stripe.com/payments/managed-payments/eligibility)).

## And Sellf?

Sellf is a shop on your own Stripe account. You get a product page, file delivery after payment, a buyer account, discount codes and a report, and no commission on sales. License keys for software are in the paid Pro version.

You file the sales tax yourself or hand it to Stripe. In Sellf you choose per product: **Regular sale** or **Managed Payments**. The second one works for one-time sales of digital products, paid by card ([how to turn it on](https://docs.sellf.app/payment-mode/)). Selling software by subscription and want to hand off the tax? Take Paddle. You provide the server for Sellf. This is Mark’s sale in the Sellf panel:

<figure><img src="/assets/blog/stripe-czy-paddle/en/krok-1-platnosci.webp" alt="Payments in the panel with one purchase and the full $25" width="907" height="787" loading="lazy" class="phone"></figure>

Choosing between platforms that file the tax for you? See [the Lemon Squeezy alternative](/en/blog/alternatywa-dla-lemon-squeezy/). Comparing fees on downloads? Look at [the cost to sell digital products](/en/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/) and [Gumroad vs Payhip](/en/blog/gumroad-czy-payhip/). Also see [what Sellf gives you free and in Pro](/en/#pricing).
