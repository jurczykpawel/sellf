---
title: "Stripe Payment Links or a shop for selling PDFs?"
keyword: "stripe payment links"
description: "Compare Stripe Payment Links with a shop for a $15 PDF. See what you keep after 20 sales, how buyers get their files and who handles sales tax."
topic: comparisons
cover:
  product: "Back exercises"
  price: "$15"
  button: "Copy link"
  result: "Download PDF"
draft: true
---

Stripe Payment Links are enough if you sell one item and can send it yourself after payment. A plain Stripe link costs less because you pay the same card fee as in Sellf and skip hosting. A shop helps when buyers want the file immediately and need to find it again a month later.

<figure class="film">
<player-stack src="/assets/blog/link-do-platnosci-czy-sklep/film-en.mp4" poster="/assets/blog/link-do-platnosci-czy-sklep/film-en.webp" title="Jake copies a Sellf link and Anna buys the exercises on her phone."></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/link-do-platnosci-czy-sklep/film-en.webp" src="/assets/blog/link-do-platnosci-czy-sklep/film-en.mp4"></video></noscript>
<figcaption>Jake copies a Sellf link and Anna buys the exercises on her phone. Sample data.</figcaption>
</figure>

## What are Stripe Payment Links?

Each link opens a page where someone can pay you. Say Jake has put together a PDF of back exercises. Anna asks in a chat where she can buy it. Jake [creates a link in his Stripe Dashboard](https://docs.stripe.com/payment-links/create) and pastes it into his reply. He doesn’t need a website.

He can send the same link to the next person or [print a QR code](https://docs.stripe.com/payment-links/share) for the studio wall. If he sells spots in a class, he can [limit how many times people can pay](https://docs.stripe.com/payment-links/customize).

## How much does a Stripe payment link cost?

For a one-time sale you pay the usual card processing fee. On December 26, 2026, [Stripe’s US pricing](https://stripe.com/pricing) lists 2.9% plus 30¢ for a domestic card. That’s about 74¢ on a $15 PDF.

## What does the buyer get after payment?

Anna sees [a confirmation message or a page Jake chooses](https://docs.stripe.com/payment-links/post-payment). Jake can also turn on [email receipts](https://docs.stripe.com/receipts). How does she get the exercises?

Jake could send everyone straight to the same public PDF. If Anna forwards that address to a friend, the friend can open it too. To check who paid first, Jake can send each file himself or connect a separate delivery service.

When we checked the [Payment Links documentation](https://docs.stripe.com/payment-links) on December 26, 2026, we couldn’t find a place for Jake to upload his PDF and for Anna to sign in later to retrieve her purchases.

## What do you keep on 20 sales a month?

Twenty buyers pay $15 each. These estimates exclude tax and apply the percentage to total sales. Rounding each transaction separately can shift the totals by a few cents.

| Option | Sales | Cards | Other costs | You keep |
|---|---|---|---|---|
| Stripe link | $300 | $14.70 | $0 | $285.30 |
| Link with Managed Payments | $300 | $14.70 | $10.50 | $274.80 |
| Sellf | $300 | $14.70 | about $6 hosting | about $279.30 |
| Sellf with Managed Payments | $300 | $14.70 | $10.50 and about $6 hosting | about $268.80 |

If you email every PDF yourself today, the extra $6 saves you 20 separate emails. For a different price, [work out your selling costs](/en/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/).

## Who handles VAT and sales tax?

With a standard Stripe link or a regular sale in Sellf, you’re responsible for applicable taxes. Both also let you hand them to Stripe. With [Managed Payments](https://stripe.com/managed-payments), Stripe becomes the merchant of record and handles indirect taxes, including VAT, in over 80 countries.

Check [which products qualify](https://docs.stripe.com/payments/managed-payments/eligibility). Ebooks are one example. The additional 3.5% applies to the total including tax, so adding tax at checkout increases the fee above the estimate. See also [how Stripe and Paddle handle tax](/en/blog/stripe-czy-paddle/).

## When is a link enough?

- You need a deposit for a service.
- You sell consultations and already email each buyer to agree on a time.
- You’re testing whether anyone will pay for your first exercise guide.

## When does a shop make more sense?

- Buyers expect instant downloads even while you’re asleep.
- You sell several guides or a course and people return for the materials.

You can still [send one person a link](/en/blog/oferta-dla-jednej-firmy/) with Sellf.

1. Add a $15 product. Under **What the buyer gets**, add a **Download Link** and paste the file address.
2. Publish it. Open **Products** and click **Copy link** beside the guide.
3. Paste the link into the chat. Anna pays on her phone and [confirms her email](/en/blog/zakup-bez-zakladania-konta/).

<img src="/assets/blog/link-do-platnosci-czy-sklep/en/krok-1.webp" alt="Back exercises in the product list with the copy link button" width="1200" height="166" loading="lazy">

<img src="/assets/blog/link-do-platnosci-czy-sklep/en/krok-2.webp" class="phone" alt="Back exercises with a Download button" width="907" height="235" loading="lazy">

A month later Anna can sign in with a link from her email and download the guide again.

## What won’t Sellf do for you?

You’ll need to set up hosting and connect your own Stripe account. For your first few orders, start with a Stripe link. When you’re spending evenings sending attachments, [price out a shop](/en/#pricing).
