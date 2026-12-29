---
title: "A multi currency revenue dashboard in one total"
keyword: "multi currency revenue dashboard"
description: "A multi currency revenue dashboard: see dollars and euros separately or as one total. An example with the European Central Bank rate and the math."
topic: payments
draft: true
cover:
  product: "Two guitar courses"
  price: "$49 and €39"
  button: "Convert to USD"
  result: "$1,396 in total"
---

A multi currency revenue dashboard in Sellf shows one total in your shop’s currency by default. If you see dollars and euros separately, choose **Convert to** and dollars. The total is for your own decisions, at today’s rate.

<figure class="film">
<player-stack src="/assets/blog/przychod-w-jednej-walucie/film-en.mp4" poster="/assets/blog/przychod-w-jednej-walucie/film-en.webp" title="Revenue in dollars and euros on the dashboard"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/przychod-w-jednej-walucie/film-en.webp" src="/assets/blog/przychod-w-jednej-walucie/film-en.mp4"></video></noscript>
<figcaption>Two amounts on the dashboard, one total and back to the split, with made-up data.</figcaption>
</figure>

## How do you read a multi currency revenue dashboard in one currency?

Mark teaches guitar. One course sells for $49, the other, for students in Europe, for €39. He has the split by currency switched on, so the dashboard shows two amounts. He wants to know what that makes together.

1. Open **Dashboard**. The currency switch appears once you have payments in at least two currencies.
2. At first it shows **Convert to** and your shop’s currency. Click it.
3. Pick **Grouped by Currency** when you want to see each currency on its own.
4. To get one total back, pick **USD** under **Convert to**. The totals, the chart and the revenue goal are converted into dollars.

The shop remembers the choice on your account, so it stays after you reload the page. The same switch is in **Payments**.

<figure><img src="/assets/blog/przychod-w-jednej-walucie/en/krok-1-osobno.webp" alt="Revenue in euros and dollars shown separately" width="902" height="400" loading="lazy" class="phone"></figure>

## What does it add up to?

An example: 20 sales at $49 and 10 at €39, with the European Central Bank reference rate of 28 December 2026, 1 € = $1.0677 ([source](https://api.frankfurter.dev/v1/2026-12-28?from=EUR&to=USD)).

| Item | Math | Amount |
|---|---|---|
| Course in dollars | 20 times $49 | $980.00 |
| Course in euros | 10 times €39 | €390.00 |
| Euros in dollars | 390 times 1.0677 | $416.40 |
| **Total** | $980.00 and $416.40 | **$1,396.40** |

The dashboard rounds it to whole dollars, $1,396, when the rate is the one in the example. By default the panel uses the European Central Bank rate. You can choose another rate source under **Integrations**, on the **Currency** tab.

<figure><img src="/assets/blog/przychod-w-jednej-walucie/en/krok-2-razem.webp" alt="One total in dollars after conversion" width="902" height="400" loading="lazy" class="phone"></figure>

## Is this the number for your accountant?

No. The conversion uses today’s rate, also for sales from months ago, so tomorrow the same sales can add up a little differently. Your books take the amounts in the currency the buyer paid in: see [the report for your accountant](/en/blog/zestawienie-dla-ksiegowej/).

If the shop cannot fetch a rate, the converted total may show 0. Switch back to the split, the amounts in each currency are still there.

## What if you sell one course abroad?

If you have a single $49 product and want a buyer in Germany to pay in euros, that is a different setting: [selling in several currencies](/en/blog/sprzedaz-w-kilku-walutach/). There the shop converts the price for the buyer and counts revenue in the shop’s currency. Here Mark has two prices in two currencies.

Still putting your second course together? See [selling a video course](/en/blog/sprzedaz-kursu-wideo/). Totals across currencies are part of Sellf at no extra charge, see [what is included](/en/#pricing).
