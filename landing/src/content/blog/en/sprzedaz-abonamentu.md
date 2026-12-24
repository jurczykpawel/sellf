---
title: "How to sell memberships online, paid monthly"
keyword: "how to sell memberships online"
description: "How to sell memberships online with Sellf: a monthly price, a free trial and members who cancel on their own. See what 30 members at $10 leave you."
topic: products
cover:
  product: "Drawing club"
  price: "$10 / month"
  button: "Join"
  result: "Access every month"
draft: true
---

How to sell memberships online with Sellf: you create a product with a monthly price, and the member’s card is charged every month. Members cancel on their own under **My Purchases** and keep access until the end of the paid period.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-abonamentu/film-en.mp4" poster="/assets/blog/sprzedaz-abonamentu/film-en.webp" title="An online membership paid monthly"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-abonamentu/film-en.webp" src="/assets/blog/sprzedaz-abonamentu/film-en.mp4"></video></noscript>
<figcaption>From setting a monthly price to the member’s view with the cancel button, with made-up data.</figcaption>
</figure>

## How to sell memberships online for $10 a month

Example: Anna runs an online drawing club. Members get a new exercise every week and talk in a Discord group.

1. She adds a product and picks **Subscription** under **What are you selling?**
2. She sets the **Recurring price** to $10 and the **Billing interval** to month.
3. If she likes, she sets a **Trial period (days)**, for example 7. The member gives a card right away and the first charge comes a week later.
4. She adds what members get: the group invitation and the exercises.

   <figure><img src="/assets/blog/sprzedaz-abonamentu/en/krok-1-cena.webp" alt="Subscription settings: recurring price, month and trial period" width="800" height="600" loading="lazy" class="phone"></figure>

## What the member sees

After paying they get a sign-in link by email. In **My Purchases**, under **Subscriptions**, they see the price, the renewal date and **Cancel subscription**. After confirming, access lasts to the end of the paid period, and until then they can resume.

<figure><img src="/assets/blog/sprzedaz-abonamentu/en/krok-2-czlonek.webp" alt="Member’s purchases: an active subscription with the Cancel subscription button" width="800" height="600" loading="lazy" class="phone"></figure>

## What 30 members at $10 leave you

30 members at $10 are $300 a month. For a US card, Stripe takes 2.9% plus 30¢ per payment ([Stripe pricing](https://stripe.com/pricing)) and another 0.7% of recurring volume ([Stripe Billing pricing](https://stripe.com/billing/pricing)). Prices checked 24 December 2026.

- cards: $8.70 plus $9.00, together $17.70,
- recurring billing: $2.10,
- you keep: $280.20.

Sellf takes no commission. You pay for a server, and taxes and invoices are your job.

## What stays on your side

Sellf sells the access, and you run the place where members meet. When a subscription ends, Sellf closes access in your store but removes nobody from Discord. Do it yourself or connect an automation.

When a member’s card is declined, Stripe tries again and the member keeps access meanwhile. Access ends when Stripe gives up and closes the subscription; you set how long it tries in Stripe. Sellf sends no email about it and has no card change under **My Purchases**, so turn on [Stripe’s failed payment emails](https://docs.stripe.com/billing/revenue-recovery/customer-emails). You can send a renewal reminder from a [Sellf webhook](https://docs.sellf.app/webhooks/).

Adding recordings? See [how to sell video courses](/en/blog/sprzedaz-kursu-wideo/). Want to write to your members? Try an [email list after purchase](/en/blog/po-zakupie-klient-na-liscie-mailowej/).

See [how Sellf handles subscriptions](/en/#feature-subscriptions).
