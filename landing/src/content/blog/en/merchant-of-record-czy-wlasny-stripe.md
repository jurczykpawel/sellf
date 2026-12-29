---
title: "Merchant of record vs payment processor guide"
keyword: "merchant of record vs payment processor"
description: "A merchant of record sells on your behalf and handles sales tax. See what it costs on a $120 course, when it is worth it and how to switch it on."
topic: comparisons
cover:
  product: "Video course"
  price: "$120"
  button: "Compare"
  result: "Who pays the tax"
draft: true
---

Merchant of record vs payment processor: a merchant of record sells to your customer in your place, issues the document and settles sales tax. With your own Stripe you pay less, while handing over the tax costs an extra 3.5% of the price and pays off when you sell to many countries.

<figure class="film">
<player-stack src="/assets/blog/merchant-of-record-czy-wlasny-stripe/film-en.mp4" poster="/assets/blog/merchant-of-record-czy-wlasny-stripe/film-en.webp" title="Switching on Managed Payments for a course in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/merchant-of-record-czy-wlasny-stripe/film-en.webp" src="/assets/blog/merchant-of-record-czy-wlasny-stripe/film-en.mp4"></video></noscript>
<figcaption>Setting the payment mode for a course and the buyer’s checkout, with made-up data.</figcaption>
</figure>

In Sellf you choose this separately for every product. You can sell one course yourself and hand another one to Stripe.

## Merchant of record vs payment processor: what changes?

In a regular sale your company is the seller. You issue the invoice and you settle the tax. With Managed Payments, Stripe sells the course under the Link brand: it issues the document and pays tax in the countries on [its list](https://docs.stripe.com/payments/managed-payments/tax-compliance). You still deliver the course, and buyers write to you about the lessons. Outside that list the duties can stay with you, so leave the details to your accountant.

## What does it cost on a $120 course?

Example: Emma sells a watercolour course for $120, and some of her buyers live abroad. We assume a US card on a US Stripe account, with [Stripe’s card rates](https://stripe.com/pricing) and the [Managed Payments price](https://stripe.com/managed-payments/pricing), checked on 29 December 2026.

| Per sale | Regular sale | Managed Payments |
|---|---:|---:|
| Card processing (2.9% and $0.30) | $3.78 | $3.78 |
| Managed Payments (3.5%) | $0 | $4.20 |
| Total | $3.78 | $7.98 |

At 20 sales a month you pay $75.60 or $159.60, so $84 more. Your account may have other rates, and other cards cost more. The tax itself is not in this sum.

## Own Stripe or hand over the tax?

- **All your buyers are in one country where you already file.** Stay with your own Stripe. You pay less.
- **People in eight countries buy your course.** Handing over the tax saves you from watching foreign rules.
- **You sell both kinds of products.** Each gets its own mode, for example the course for abroad in Managed Payments and consulting in a regular sale.

## How do you switch it on in Sellf?

First activate the service in your Stripe account. Stripe decides whether the account is eligible. Then, in your shop panel:

1. Open **Settings**, **Payments**, section **Payment mode**.
2. Tick **Offer Managed Payments in this shop** and click **Save**.

<figure><img src="/assets/blog/merchant-of-record-czy-wlasny-stripe/en/krok-1-ustawienie.webp" alt="The Payment mode section with Managed Payments offered in the shop" width="1440" height="969" loading="lazy"></figure>

3. Open the product and choose **Managed Payments** under the price.
4. In **What does the buyer get?** choose **Video course to watch online** and click **Update Product**.

<figure><img src="/assets/blog/merchant-of-record-czy-wlasny-stripe/en/krok-2-tryb.webp" alt="The course with Managed Payments, the video course category and the $4.20 fee at $120" width="1440" height="751" loading="lazy"></figure>

The Managed Payments fee at your price appears under the choice; card processing comes on top. The mode covers one-time sales of digital products with a gross price. Subscriptions, events, “pay what you want”, bank transfer, BLIK and Przelewy24 stay with the regular sale.

## What does the buyer see?

Before paying, the buyer learns that Link handles the payment and the document. They pay by card, get the document from Link and the course access from your shop. Their card statement shows a name starting with `LINK.COM*`.

<figure><img src="/assets/blog/merchant-of-record-czy-wlasny-stripe/en/krok-3-kasa.webp" alt="Course checkout saying Link handles the payment and sales document" width="974" height="1200" loading="lazy" class="phone"></figure>

Still choosing a provider? Compare [Stripe and Paddle](/en/blog/stripe-czy-paddle/) and see [what selling digital products costs](/en/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/). Sellf takes no commission on sales, and the [plans are here](/en/#pricing). The [documentation](https://docs.sellf.app/payment-mode/) has the full rules.
