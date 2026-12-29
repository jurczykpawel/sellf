---
title: "Failed subscription payment: what about access"
keyword: "failed subscription payment"
description: "A failed subscription payment in Sellf: you choose how many days a member keeps access. The default is 14 days, and a successful charge restores it."
topic: access
draft: true
cover:
  product: "Knitting club"
  price: "$12 / mo"
  button: "Pay"
  result: "14 days to fix it"
---

After a failed subscription payment, Sellf lets you choose how many days a member keeps access. The default is 14 days. Stripe tries to charge again in that time, and a successful payment restores access.

<figure class="film">
<player-stack src="/assets/blog/nieudana-platnosc-za-abonament/film-en.mp4" poster="/assets/blog/nieudana-platnosc-za-abonament/film-en.webp" title="A card fails when a subscription renews"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/nieudana-platnosc-za-abonament/film-en.webp" src="/assets/blog/nieudana-platnosc-za-abonament/film-en.mp4"></video></noscript>
<figcaption>From the number of days on the product to a paid subscription again, with made up data in Stripe test mode.</figcaption>
</figure>

## Failed subscription payment: when does access end?

Example: Megan runs a knitting club for $12 a month. One member, Beth, has an expired card. It is a common reason and easy to sort out calmly.

1. Megan opens **Products** and edits the subscription.
2. Next to the subscription settings she types a number in **Access after a failed payment (days)**, from 0 to 90.
3. She clicks **Update Product**.

<figure><img src="/assets/blog/nieudana-platnosc-za-abonament/en/dni-dostepu.webp" alt="Access after a failed payment (days) field set to 14" width="880" height="600" loading="lazy" class="phone"></figure>

The days count from the end of the last paid period. A change also applies to current members, from the next failed attempt.

## What Beth sees, and what Megan sees

During those days Beth opens the patterns as usual. Under **My Purchases** the subscription says **Past due**.

<figure><img src="/assets/blog/nieudana-platnosc-za-abonament/en/zalegla.webp" alt="Beth’s purchases: a subscription marked Past due" width="880" height="600" loading="lazy" class="phone"></figure>

She cannot change the card in the shop yet. She enters a new one through the link in Stripe’s email, so switch on [failed payment emails](https://docs.stripe.com/billing/revenue-recovery/customer-emails) in Stripe, with a link to a Stripe page. Once the charge goes through, the subscription is paid again.

<figure><img src="/assets/blog/nieudana-platnosc-za-abonament/en/oplacona.webp" alt="Beth’s purchases: the subscription is active again" width="880" height="600" loading="lazy" class="phone"></figure>

If the days pass without payment, Beth sees **Access Expired**. Megan sees the end date under **Users**, and the failed charge itself in her Stripe dashboard.

## What to set in Stripe so it works together

Sellf looks after access, and Stripe collects the money. So go through three settings once:

1. **Failed payment emails.** Switch them on under **Revenue recovery → Emails** and pick the link to a Stripe page. That is where Beth adds her new card.
2. **Retries.** The default two weeks of retries can stay. If you give more days in Sellf, make the window longer.
3. **After the last attempt.** Choose to cancel the subscription so it does not linger forever.

It also helps to tell your members once that a card problem brings an email from Stripe with a link. They will not be surprised when they see it, and they know where to click.

## How many days should you set?

| Days | Good for | What happens |
|---|---|---|
| 0 | costly material you only open to paid members | access ends as soon as the card is declined |
| 7 | weekly new content | a week to add a new card |
| 14 | the starting value | matches Stripe’s retries |
| 30 | long memberships with loyal members | a month of slack, set a month of retries in Stripe |

By default Stripe retries up to 8 times within 2 weeks ([Smart Retries](https://docs.stripe.com/billing/revenue-recovery/smart-retries)), so 14 days fits as it is. You change the window under **Billing → Revenue recovery → Retries**. When Stripe cancels the subscription after the last attempt, access ends with it, so do not give more days in Sellf than the retries last.

An example in numbers, not a customer result: the club has 60 members at $12, so $720 a month. Three cards fail. Two members pay the next week, which leaves 59 payments, or $708 before Stripe fees.

This setting has been in Sellf since 2026.12.6 of December 26, 2026. See how to open a club in [selling subscriptions](/en/blog/sprzedaz-abonamentu/). If someone paid and has no access, try [this guide](/en/blog/klient-zaplacil-i-nie-ma-dostepu/). See also [how Sellf handles subscriptions](/en/#feature-subscriptions).
