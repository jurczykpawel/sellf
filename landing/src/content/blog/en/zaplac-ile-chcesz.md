---
title: "Pay what you want pricing for a first product"
keyword: "pay what you want pricing"
description: "Pay what you want pricing: set a lowest amount and three suggestions in Sellf, let buyers choose or type their own, and see what people actually pay."
topic: products
cover:
  product: "A recipe collection PDF"
  price: "from $5"
  button: "Choose amount"
  result: "Pay what you want"
draft: true
---

Pay what you want pricing is a way to set your first price when you do not know it. You set a lowest amount and two or three suggestions, the buyer picks one or types their own. After a dozen sales you see what people pay.

<figure class="film">
<player-stack src="/assets/blog/zaplac-ile-chcesz/film-en.mp4" poster="/assets/blog/zaplac-ile-chcesz/film-en.webp" title="Pay what you want in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zaplac-ile-chcesz/film-en.webp" src="/assets/blog/zaplac-ile-chcesz/film-en.mp4"></video></noscript>
<figcaption>From setting the amounts to the payment in your dashboard, on made-up data.</figcaption>
</figure>

## How do you set up pay what you want pricing?

Kuba wrote a first recipe collection as a PDF and does not know whether it should cost $9 or $29. There is no need to guess. In Sellf it takes three steps:

1. In the product, in the price section, enter $20 as the price and tick **Allow customer to choose price**.
2. In **Minimum Price**, enter $5.
3. Next to **Show buttons with predefined amounts**, enter the suggestions: $10, $20 and $30. Save the product.

<figure><img src="/assets/blog/zaplac-ile-chcesz/en/krok-1-ustawienie.webp" alt="Allow customer to choose price ticked, a minimum of 5 and suggestions 10, 20, 30" width="802" height="590" loading="lazy" class="phone"></figure>

At checkout the buyer sees **Choose Your Amount**: three buttons, a field for their own amount and a note about the minimum. The price from step 1 is selected to start with, so it works as your hint.

<figure><img src="/assets/blog/zaplac-ile-chcesz/en/krok-2-kwota.webp" alt="The Choose Your Amount block with three suggestions and an own-amount field" width="1003" height="562" loading="lazy" class="phone"></figure>

## A worked example with 20 sales

These are made-up payments, to show how to count. For a standard US card Stripe takes 2.9% plus 30¢ ([Stripe pricing](https://stripe.com/pricing), checked on 24 December 2026).

| Amount | Sales | Total | Stripe fee | You keep |
|---|---|---|---|---|
| $10 | 8 | $80 | $4.72 | $75.28 |
| $20 | 9 | $180 | $7.92 | $172.08 |
| $30 | 3 | $90 | $3.51 | $86.49 |
| **Total** | **20** | **$350** | **$16.15** | **$333.85** |

The average payment is $17.50, and after the fee you keep $16.69 per sale. Sellf takes no commission. Your shop runs on your own server, so count that cost separately.

Now a small payment. At $1 Stripe takes 33¢, about a third. At $5 it is 45¢, and at $20 it is 88¢. The fixed 30¢ weighs more the smaller the amount, so give your lowest amount some room.

After the sales you see every payment and its amount in **Payments**.

<figure><img src="/assets/blog/zaplac-ile-chcesz/en/krok-3-platnosci.webp" alt="The payments list with different amounts from buyers" width="864" height="685" loading="lazy" class="phone"></figure>

## Rules worth knowing

- **The lowest amount** is $0.50 or zero. Do not set it between those, because Stripe will not accept such a payment.
- **Free** works too: set the minimum to 0 and the buyer can get the product without paying, by giving an email.
- **Subscriptions** have a fixed price in the dashboard. You turn on the choice of amount for a one-time product.
- **A discount code** works together with the chosen amount. The discount is taken off the amount the buyer picked. The buyer gets it in a checkout link.

## When a fixed price is better

If the product has a set value and you do not want anyone to pay less, just enter a price and leave the option off. A fixed price also suits a service with a clear scope, or access that costs you money. Letting buyers choose helps at the start: after a dozen sales you can move to the price that came up most often.

See how to add a file to a product in [selling e-books on your own website](/en/blog/sprzedaz-plikow-i-ebookow/). If you do not yet know whether anyone will buy it, start by [collecting emails before your launch](/en/blog/maile-przed-premiera/). See also [what Sellf gives you free and in Pro](/en/#pricing).
