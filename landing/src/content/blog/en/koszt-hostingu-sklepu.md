---
title: "Self hosted store hosting cost: $0 or a server?"
keyword: "self hosted store hosting cost"
description: "Self hosted store hosting cost with Sellf: try it for $0, run a small server with a domain for about $7 and see when to pay for the database."
topic: payments
draft: true
cover:
  product: "A $15 e-book"
  price: "$7 a month"
  button: "Count"
  result: "One sale"
---

The self hosted store hosting cost with Sellf is $0 while you try it and about $7 a month once the shop takes money, for a small server and a domain. The bill grows when you pay for the database or for Vercel.

<figure class="film">
<player-stack src="/assets/blog/koszt-hostingu-sklepu/film-en.mp4" poster="/assets/blog/koszt-hostingu-sklepu/film-en.webp" title="The first sale in Nina’s shop"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/koszt-hostingu-sklepu/film-en.webp" src="/assets/blog/koszt-hostingu-sklepu/film-en.mp4"></video></noscript>
<figcaption>Emma buys Nina’s first e-book, and Nina sees the revenue on the dashboard. The data is made up, and the payment runs in Stripe test mode.</figcaption>
</figure>

## What does self hosted store hosting cost each month?

The Sellf software is free. You pay for three things: the place where it runs, the database with your orders and the domain, which is the address of the shop.

Here is an example. Nina is getting a first e-book ready at $15 and wants to know the fixed bill before setting anything up. Prices checked on 30 December 2026:

| Setup | Per month | Who it is for |
|---|---|---|
| Free Vercel and free database | $0 | a trial with test payments |
| Small server, free database, domain | about $7 | a first shop that sells |
| Paid Vercel, free database, domain | about $21 | no server to look after |
| Small server, paid database, domain | about $32 | more room and daily backups |
| Paid Vercel, paid database, domain | about $46 | no server and a bigger database |

Where the numbers come from:

- **Small server** with 1 GB of memory: [$6 at DigitalOcean](https://www.digitalocean.com/pricing/droplets).
- **A .com domain**: about [$12 a year at Porkbun](https://porkbun.com/products/domains), so about $1 a month.
- **Vercel Pro**: [$20](https://vercel.com/docs/plans/pro-plan).
- **Paid database**: [from $25](https://supabase.com/pricing).

Prices exclude any tax the provider adds. Stripe’s fee depends on your sales, so it is not a running cost.

## Why not $0 forever?

Vercel’s free plan is only for [personal or non-commercial use](https://vercel.com/legal/terms). We count a shop that takes money as commercial, so $0 is the price of a trial.

The free Supabase database gives you [500 MB, 1 GB of file storage and 2 active projects](https://supabase.com/pricing), and it is paused after a week with no activity. You can keep large files and videos outside it, as in [secure file downloads](/en/blog/bezpieczne-pliki-do-pobrania/).

## When should you pay for the database?

When you run out of room or want daily backups kept by the provider. On your own server, an update from the admin panel tries to save a copy of the database there first, but it does not do that every day. See the [update guide](https://docs.sellf.app/ui-upgrades/).

## How many sales cover the bill?

Stripe’s fee for a US card is [2.9% plus 30¢](https://stripe.com/pricing). On a $15 e-book that is 74¢, so $14.26 stays, before any tax. One sale a month covers a $7 bill, a $32 bill needs three, and a $46 bill needs four.

This is the e-book page that sale comes from.

<figure><img src="/assets/blog/koszt-hostingu-sklepu/en/krok-1-produkt.webp" alt="Nina’s e-book page with the $15 price and an email field" width="1056" height="1258" loading="lazy" class="phone"></figure>

After the purchase the dashboard shows the first revenue.

<figure><img src="/assets/blog/koszt-hostingu-sklepu/en/krok-2-pulpit.webp" alt="The first revenue on the Sellf dashboard" width="898" height="506" loading="lazy" class="phone"></figure>

## When is your own shop not worth it?

With only a few sales a month, an account without a subscription costs less. The numbers are in [the cost of selling digital products](/en/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/). Count your time as well: installing and updating is work. To see what stays from one sale, read [what is left from a course](/en/blog/ile-zostaje-z-kursu-za-299-zl/). See [what Sellf gives you free and in Pro](/en/#pricing).
