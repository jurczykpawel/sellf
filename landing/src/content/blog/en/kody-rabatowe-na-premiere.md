---
title: "Launch discount code with a limit and end date"
keyword: "launch discount code"
description: "A launch discount code in Sellf: set the percentage, a use limit and an end date, send a link with the discount applied and watch the counter."
topic: products
cover:
  product: "A baking course"
  price: "-20%"
  field: "link with code"
  button: "Buy for less"
  result: "30 spots"
draft: true
---

A launch discount code takes three moves: you create the code, set a use limit and an end date, then send a link that already carries the discount. The reader types nothing, and you see how many people used it.

<figure class="film">
<player-stack src="/assets/blog/kody-rabatowe-na-premiere/film-en.mp4" poster="/assets/blog/kody-rabatowe-na-premiere/film-en.webp" title="Launch discount code in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/kody-rabatowe-na-premiere/film-en.webp" src="/assets/blog/kody-rabatowe-na-premiere/film-en.mp4"></video></noscript>
<figcaption>From creating the code to the usage counter, on made-up data.</figcaption>
</figure>

## How do you set up a launch discount code?

Ola opens sales of a $50 course and wants newsletter readers to pay 20% less, but only the first 30 of them and only until Sunday. In the dashboard she opens **Coupons** and clicks **Create Coupon**:

1. **Coupon Code:** START20.
2. Type **Percentage**, value 20.
3. **Global Usage Limit:** 30. **Per User Limit** is one use by default.
4. **Valid Until:** Monday. The code stops when Monday begins in UTC, which is Sunday evening in the US. To cover all of Sunday there, pick Tuesday.
5. **Product Restriction:** she ticks her course and clicks **Save Coupon**.

<figure><img src="/assets/blog/kody-rabatowe-na-premiere/en/krok-1-kupon.webp" alt="The coupon with a limit of 30 uses, an end date and the course ticked" width="931" height="1241" loading="lazy" class="phone"></figure>

In the email she pastes the course link with `?coupon=START20` added, for example `yourshop.com/p/baking-course?coupon=START20`. At checkout the buyer sees the code, the discount and the lower total right away. There is no empty code box for passers by, so nobody goes hunting for codes online.

<figure><img src="/assets/blog/kody-rabatowe-na-premiere/en/krok-2-kasa.webp" alt="Checkout with the START20 code applied and a price of $40" width="974" height="1246" loading="lazy" class="phone"></figure>

In **Coupons**, the **Usage** column is your counter, 1 / 30 after the first sale.

<figure><img src="/assets/blog/kody-rabatowe-na-premiere/en/krok-3-licznik.webp" alt="The coupon list with the usage counter of START20" width="864" height="278" loading="lazy" class="phone"></figure>

## The numbers for 30 sales

This is an example, not a customer result. For a standard US card Stripe takes 2.9% plus 30¢ ([Stripe pricing](https://stripe.com/pricing), checked on 24 December 2026).

| | No code | With 20% off |
|---|---|---|
| Course price | $50 | $40 |
| 30 sales | $1,500 | $1,200 |
| Stripe fee | $52.50 | $43.80 |
| **You keep** | **$1,447.50** | **$1,156.20** |

With the same number of sales, the discount costs Ola $291.30. It pays off if more people buy because of it. Sellf takes no commission. The numbers leave out sales tax and the cost of the server your shop runs on.

## What the buyer sees when the offer ends

- **After the end date or after 30 uses** checkout shows the normal price and the note “Invalid coupon code” next to the code. Say so in your email, so nobody is surprised.
- **A list of addresses:** in **Email Restriction** you can enter addresses, for example teachers from one school. The buyer types their email and clicks **Apply**.
- **Subscriptions:** codes do not work with them.
- **An order bump:** a code limited to the course lowers only the course. A code for all products also lowers the add-on, unless you tick **Exclude Order Bumps**.

## When a sale price without a code is better

If everyone who visits should get the discount, set a **Sale Price** on the product with a date in **Sale Ends**, and a **Quantity Limit** if you like. Sellf then shows the sale price together with the lowest price of the last 30 days. Choose a code when the discount is for your readers or for particular people.

Gather those readers first with [emails before your launch](/en/blog/maile-przed-premiera/). If the code should belong to someone who recommends your course, see the [affiliate program](/en/blog/program-partnerski/). See also [what Sellf gives you free and in Pro](/en/#pricing).
