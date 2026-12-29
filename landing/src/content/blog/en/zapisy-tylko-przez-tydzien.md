---
title: "Open cart window for a course launch, on auto"
keyword: "open cart window for a course launch"
description: "Set an opening and a closing date and your shop starts and stops the sale itself. Outside those dates it collects a waitlist and buyers keep access."
topic: selling
cover:
  product: "Photo course"
  price: "$120"
  field: "your@email.com"
  button: "Notify Me"
  result: "Closes on time"
draft: true
---

An open cart window for a course launch takes two dates: when sales start and when they end. Your shop opens and closes by itself, and outside those dates it shows a waitlist signup instead of the checkout. Buyers keep their access.

<figure class="film">
<player-stack src="/assets/blog/zapisy-tylko-przez-tydzien/film-en.mp4" poster="/assets/blog/zapisy-tylko-przez-tydzien/film-en.webp" title="A course on sale for one week"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zapisy-tylko-przez-tydzien/film-en.webp" src="/assets/blog/zapisy-tylko-przez-tydzien/film-en.mp4"></video></noscript>
<figcaption>From typing the two dates to the waitlist after closing, with made-up data.</figcaption>
</figure>

## Open cart window for a course launch: how do I set it up?

Megan teaches a group photography course twice a year. She wants to open enrollment for one week and then get on with teaching.

1. She connects her email tool. In the **Webhooks** panel she clicks **Add Endpoint**, pastes the address from the tool or from n8n, and ticks **Waitlist Signup**. This needs the free Registered licence.
2. She adds the product “Group photography course” for $120. She puts the price and the course dates in the description, because the waitlist page shows no price.
3. Under **Sales and settlement** she sets **Available From** (Monday, 8 a.m.) and **Available Until** (Sunday, 11:59 p.m.).
4. She switches on **Enable Waitlist Signup** and saves the product.
5. She sends her readers the link to the course page.

On launch day and on closing day Megan does not click anything.

<figure><img src="/assets/blog/zapisy-tylko-przez-tydzien/en/krok-1-daty.webp" alt="The Available From and Available Until dates with the waitlist signup switched on" width="931" height="871" loading="lazy" class="phone"></figure>

## What does a visitor see?

| When they arrive | What they see |
|---|---|
| Before the window opens | The course name and description, “This product is not yet available” and the waitlist form |
| While it is open | The usual page with the price and payment |
| After it closes | The name and description, “This product is no longer available” and the waitlist form |

On the waitlist a visitor types their email, accepts the terms and clicks **Notify Me**. The address goes straight to the email tool, and **Webhooks** shows that the delivery worked. Sellf does not keep the list itself, so Megan writes to it from her email tool before the next round.

<figure><img src="/assets/blog/zapisy-tylko-przez-tydzien/en/krok-2-lista.webp" alt="The course page after closing with the waitlist form and the confirmation" width="936" height="1586" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/zapisy-tylko-przez-tydzien/en/krok-3-logi.webp" alt="Webhook logs with a successful waitlist delivery" width="941" height="586" loading="lazy"></figure>

Outside the window the course leaves the shop and its search. The waitlist page is reached by the link you send out.

If you leave the waitlist off, a new visitor will not see the course page at all after the window closes.

## What happens to people who already bought?

Closing sales takes nothing away. A buyer signs in and watches the lessons as before. If you want access itself to run out, that is a separate setting, described in [selling time-limited access](/en/blog/dostep-na-czas/). There the buyer's access expires, here only the sale does.

Before the second round Megan changes both dates and writes to the list. If the new round has different lessons, or past students should be able to buy it again, she creates a separate product.

A sales window suits a course that already exists. If you are still checking whether anyone wants it, start with a [waitlist before you record the course](/en/blog/lista-oczekujacych-przed-kursem/).

## How much is left from one round?

This is an example, not a customer result. In one week 20 people buy at $120. Stripe charges 2.9% plus 30¢ for a US card on a US account ([Stripe pricing](https://stripe.com/pricing), checked on 29 December 2026).

| | 20 students at $120 |
|---|---|
| Revenue | $2,400 |
| Stripe fees | $75.60 |
| **You keep** | **$2,324.40** |

Sellf takes no commission. The figures leave out sales tax and the cost of the server your shop runs on.

For what to send before the doors open, read about [emails before a launch](/en/blog/maile-przed-premiera/). See also the [Sellf waitlist](/en/#feature-waitlist) and [what you get for free](/en/#pricing).
