---
title: "How to sell a 30 day challenge with timed access"
keyword: "30 day challenge"
description: "Sell a 30 day challenge in Sellf: type 30 days in the product, every buyer gets their own end date, access closes by itself and can be bought again."
topic: products
cover:
  product: "30 meat-free days"
  price: "$20"
  field: "30 days access"
  button: "Join"
  result: "30 days"
draft: true
---

To sell a 30 day challenge, you type 30 days of access into the product. Every buyer gets their own end date, counted from the purchase. When it passes, the materials close by themselves and the buyer can buy again.

<figure class="film">
<player-stack src="/assets/blog/dostep-na-czas/film-en.mp4" poster="/assets/blog/dostep-na-czas/film-en.webp" title="30 day access in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/dostep-na-czas/film-en.webp" src="/assets/blog/dostep-na-czas/film-en.mp4"></video></noscript>
<figcaption>From the days field to the screen after the end date, on made-up data.</figcaption>
</figure>

## How do you sell a 30 day challenge with timed access?

Marta opens a “30 days of meat-free cooking” challenge for $20. She wants everyone to have the recipes for 30 days from the purchase.

1. She adds the product and puts the recipes under **What the buyer gets**.
2. In **Default Access Duration (days)** she types 30. An empty field means access with no end.
3. She saves the product and sends her readers the link.

<figure><img src="/assets/blog/dostep-na-czas/en/krok-1-pole.webp" alt="The Default Access Duration field filled in with 30" width="802" height="365" loading="lazy" class="phone"></figure>

In the shop a small badge shows the number of days, so buyers know before paying how long they get.

## What the buyer sees

After buying, Anna opens **My Products** and sees “Expires” with a date and time. The same date is on the page with the recipes.

<figure><img src="/assets/blog/dostep-na-czas/en/krok-2-data.webp" alt="The My Products list with the date access expires" width="821" height="1090" loading="lazy" class="phone"></figure>

When the date passes, the recipes give way to “Access Expired” and a “Purchase Again” button with the price. Anna clicks, pays and gets another 30 days. She cannot buy the same thing again while her access is still running, so she renews after it ends. You can also set a different date for her yourself in the **Users** panel.

<figure><img src="/assets/blog/dostep-na-czas/en/krok-3-wygasl.webp" alt="The Access Expired screen with a Purchase Again button" width="936" height="1642" loading="lazy" class="phone"></figure>

Sellf does not send a reminder before access ends, so mention the date in your invitation email. When access ends, Sellf can tell your email tool through a [webhook](https://docs.sellf.app/webhooks/) (it needs a free license registration).

## When everyone starts on the same day

Marta starts cooking on 8 January. Under **Sales and settlement** she sets **Available From** to 1 January, 12:00 am and **Available Until** to 7 January, 11:59 pm, and types 37 days of access. That way even a buyer from the first day keeps the recipes until the challenge ends. Later buyers keep them a little longer. When sales close, buyers still see the materials until their own date.

## A second example: a meal plan for one month

A dietitian sells a January meal plan as its own product with 30 days of access. In February there is a new plan. A client who wants to carry on buys the next one.

## What is left from 40 sales

This is an example, not a customer result. For a standard US card Stripe takes 2.9% plus 30¢ ([Stripe pricing](https://stripe.com/pricing), checked on 24 December 2026).

| | 40 sales at $20 |
|---|---|
| Revenue | $800 |
| Stripe fee | $35.20 |
| **You keep** | **$764.80** |

Sellf takes no commission. The numbers leave out sales tax and the cost of the server your shop runs on.

## When a subscription is the better choice

If you add new recipes every month and want the client to pay without clicking, pick [selling memberships](/en/blog/sprzedaz-abonamentu/). A 30 day pass fits when the challenge has a start and an end and the buyer pays once. See also [what Sellf gives you free and in Pro](/en/#pricing).
