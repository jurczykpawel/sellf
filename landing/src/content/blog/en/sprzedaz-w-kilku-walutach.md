---
title: "Sell digital products in multiple currencies"
keyword: "sell digital products in multiple currencies"
description: "One course at $32, and a buyer in Germany sees and pays €31. See how to turn on euro prices, who pays for conversion and when to set a fixed price."
topic: payments
cover:
  product: "Watercolor course"
  price: "$32, €31"
  button: "Pay in euros"
  result: "One link for everyone"
draft: true
---

You can sell digital products in multiple currencies without creating a separate product for each one. In Sellf, set one price, say $32, and turn on foreign sales. A buyer in Germany opens the same link, sees €31 and pays exactly that.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-w-kilku-walutach/film-en.mp4" poster="/assets/blog/sprzedaz-w-kilku-walutach/film-en.webp" title="A watercolor course in dollars and euros"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-w-kilku-walutach/film-en.webp" src="/assets/blog/sprzedaz-w-kilku-walutach/film-en.mp4"></video></noscript>
<figcaption>Turning on the euro and the course page on a German buyer’s phone, using sample data.</figcaption>
</figure>

## How do you sell digital products in multiple currencies?

Say you teach watercolor painting like Nora. Every Sunday you send your readers a sketch to print, with a link to your full PDF course. Readers in the US see $32. A reader in Germany sees €31, so she has nothing to convert.

Next to the price she has a **Currency** list. If she’d rather pay in dollars, she switches there.

Your shop recognizes the buyer’s country when your site runs behind Cloudflare or on Vercel. Otherwise the buyer starts with the dollar price and picks euros from the list.

## How do I turn on euro prices?

1. Open **Settings**, then **Payments**, and find **Foreign sales**.
2. Choose **Sellf conversion**. The euro, dollar and pound are already ticked. Add other currencies or untick the ones you don’t want.
3. Click **Save**. Then open the product page and pick euros from the list next to the price.

<figure><img src="/assets/blog/sprzedaz-w-kilku-walutach/en/krok-1-ustawienia.webp" alt="Foreign sales with conversion selected and the euro ticked" width="926" height="1447" loading="lazy" class="phone"></figure>

## Where does €31 come from?

Sellf takes the current exchange rate and adds 2% toward the cost of conversion. At $1 = €0.9359, $32 comes to €30.55. A whole dollar price stays a whole euro price, so it rounds up to €31. A $19.99 price keeps its .99 ending the same way.

You can set the margin from 0 to 10% or turn rounding off. Exchange rates move, so next month the buyer may see €32. The amount in an order that’s already open doesn’t change.

<figure><img src="/assets/blog/sprzedaz-w-kilku-walutach/en/krok-2-waluta.webp" alt="The course page on a phone with the price of €31 and the Currency list" width="893" height="739" loading="lazy" class="phone"></figure>

## What if I want a fixed price of €29?

Create a second product. Choose **Duplicate** on the course, enter 29 and select **EUR**. Both copies use the same [link to your file](/en/blog/sprzedaz-plikow-i-ebookow/), and you send each audience its own address. This also works for subscriptions and events, because their price stays in the product currency.

## Who pays for currency conversion?

If you settle in dollars, [Stripe converts incoming euros](https://docs.stripe.com/payouts/multicurrency-settlement) by default and charges for it. That’s why Sellf adds 2% to the price. Check your rate on [Stripe’s pricing page](https://stripe.com/pricing). You don’t need a euro bank account.

Ask your accountant how to handle VAT on sales to EU customers. You can also [hand it to Stripe](/en/blog/stripe-czy-paddle/). Stripe then picks the buyer’s currency.

## Can buyers use local payment methods?

Some work in one currency only. For example, [Poland’s BLIK](/en/blog/blik-i-przelewy24-w-sklepie/) [needs Polish złoty](https://docs.stripe.com/payments/blik). Cards work with both the dollar and the euro price.

## How do I see sales in both currencies?

Order details show both amounts: what the buyer paid in euros and what that is in dollars at the rate fixed on the order. Dashboard revenue counts the order in dollars, so you have nothing to add up by hand.

[See what’s included in the free version of Sellf](/en/#pricing).
