---
title: "A waitlist page before you record the course"
keyword: "waitlist page"
description: "A waitlist page shows who is curious, a presale shows who will buy. See how to check demand for your course in Sellf before you record a single lesson."
topic: funnels
cover:
  product: "Pottery course"
  price: "$49"
  field: "your@email.com"
  button: "Notify Me"
  result: "You're on the list"
draft: true
---

A waitlist page shows who is curious, and a payment shows who will buy. Put up your course page with the price, collect sign-ups, then sell the first seats before you record. Only then do you know whether weeks of work are worth it.

<figure class="film">
<player-stack src="/assets/blog/lista-oczekujacych-przed-kursem/film-en.mp4" poster="/assets/blog/lista-oczekujacych-przed-kursem/film-en.webp" title="A waitlist before the course"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/lista-oczekujacych-przed-kursem/film-en.webp" src="/assets/blog/lista-oczekujacych-przed-kursem/film-en.mp4"></video></noscript>
<figcaption>From the switch in the product to a sign-up that travels on, on made-up data.</figcaption>
</figure>

## How do you set up a waitlist page in Sellf?

Ola wants to record a pottery course, but that is 40 hours of work. First she checks whether anyone wants it.

1. She connects her email tool. Under **Webhooks** she clicks **Add Endpoint**, pastes the address from the tool or from n8n and ticks **Waitlist Signup**. This needs a free Registered license.
2. She adds the product “Pottery course” at $49. In the description she writes the price and the start date, because the sign-up page does not show the price by itself.
3. Under **Sales and settlement** she ticks **Enable Waitlist Signup**.
4. She unticks **Product is active and visible to users**, saves and sends the link to her regulars.

<figure><img src="/assets/blog/lista-oczekujacych-przed-kursem/en/krok-1-przelacznik.webp" alt="The waitlist signup switched on and the active product box unticked" width="800" height="400" loading="lazy" class="phone"></figure>

Visitors see the course name, the description and a form. They type their email, accept the terms and click **Notify Me**.

<figure><img src="/assets/blog/lista-oczekujacych-przed-kursem/en/krok-2-strona.webp" alt="The course page with the sign-up form and the confirmation" width="800" height="900" loading="lazy" class="phone"></figure>

Every sign-up goes straight to the connected tool. The list lives there, and on launch day **you** write to it from there.

<figure><img src="/assets/blog/lista-oczekujacych-przed-kursem/en/krok-3-logi.webp" alt="Webhook logs with a successful waitlist delivery" width="800" height="300" loading="lazy" class="phone"></figure>

## A sign-up is not enough: sell the first seats

Once the list has names, Ola activates the product and writes a short note under **What the buyer gets** with the date the lessons arrive. Then she emails the list: “first seats, I record if enough of you join”. She adds lessons to the same product, and buyers see them in their account.

| What someone did | What it tells you |
|---|---|
| Joined the waitlist | The topic interests them and it cost them nothing |
| Paid in the presale | They want this course at this price |

If too few seats sell, you give the money back under **Payments** with **Refund** and you do not record. Say so before people pay. Stripe does not return its fee on a refund, so that fee is the only cost of the test.

## How many seats have to sell?

This is an example, not a customer result. Ola counts 40 hours at $25, so $1,000. For a standard US card Stripe takes 2.9% plus 30¢ ([Stripe pricing](https://stripe.com/pricing), checked on 24 December 2026), so about $47.28 is left from $49.

- 21 seats bring about $993, not enough.
- 22 seats bring about $1,040, her time is covered.

Sellf takes no commission. The numbers leave out sales tax and the cost of the server.

If you would rather hand out something right away, a [free chapter of the course](/en/blog/maile-przed-premiera/) is a different route: there you collect addresses in return for material. See also [sign-ups in Sellf's features](/en/#feature-leads) and [what is free](/en/#pricing).
