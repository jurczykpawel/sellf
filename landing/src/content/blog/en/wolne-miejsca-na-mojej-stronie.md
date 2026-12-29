---
title: "Show remaining seats on your website, with price"
keyword: "show remaining seats on your website"
description: "Show remaining seats on your website with a ready snippet: visitors see how many places are left and what they cost now, and one click opens checkout."
topic: integrations
draft: true
cover:
  product: "Lake cruise"
  price: "$100"
  button: "Buy a seat"
  result: "4 seats left"
---

You can show remaining seats on your website, the one you already have, with a ready piece of code. You set up dates and prices in Sellf, and your page asks the store how many seats are left and what they cost now. A click on the counter opens checkout for that exact date.

<figure class="film">
<player-stack src="/assets/blog/wolne-miejsca-na-mojej-stronie/film-en.mp4" poster="/assets/blog/wolne-miejsca-na-mojej-stronie/film-en.webp" title="A seat counter on a cruise page"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/wolne-miejsca-na-mojej-stronie/film-en.webp" src="/assets/blog/wolne-miejsca-na-mojej-stronie/film-en.mp4"></video></noscript>
<figcaption>The counter on the organiser’s page before and after a sale, with made-up data.</figcaption>
</figure>

## How do you show remaining seats on your website?

Tom runs weekend cruises on a lake. The trip is described on his own website, and the seats are sold in Sellf. A cruise has 12 seats: 6 at $100 and 6 at $115. If he sells all of them he collects 6 × $100 and 6 × $115, which is $1,290. After two sales the counter says “4 seats at $100, then $115”. This is an example; your numbers can differ.

1. Set up a session with a seat pool and price tiers in the store. [Selling workshop seats](/en/blog/sprzedaz-miejsc-na-warsztaty/) shows it step by step.
2. Add your page address in your store’s hosting settings, in the `SELLF_EMBED_ALLOWED_ORIGINS` variable, so that your page can ask about seats. Enter only the start of it, such as `https://tomscruises.com`, without the rest of the link, and restart the store. The same step is described in [checkout on your own website](/en/blog/formularz-zapisu-na-wlasnej-stronie/).
3. Paste the snippet where the counter should be and change two lines: the store address and the product address.

```html
<div id="seats"></div>
<script>
  const shop = 'https://shop.example.com'; // 1. your store address
  const product = 'cruise'; // 2. product address: what follows /p/ in its link
  const box = document.querySelector('#seats');
  const line = (text, query = '') => Object.assign(document.createElement('a'),
    { href: `${shop}/p/${product}${query}`, textContent: text, style: 'display:block' });
  box.append(line('Check free seats'));
  fetch(`${shop}/api/public/products/${product}/availability`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then(({ currency, sessions }) => {
      const money = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' }).format(n);
      if (sessions.length) box.replaceChildren(...sessions.map((s) => {
        const day = new Date(s.startsAt).toLocaleDateString('en-US', { timeZone: s.timezone, day: 'numeric', month: 'long' });
        const tier = s.currentTier;
        if (!tier || s.soldOut) return line(`${day}: ${s.soldOut ? 'No seats left' : 'sign-ups closed'}`);
        const left = tier.seatsLeft ?? s.remaining;
        const word = left === 1 ? 'seat' : 'seats';
        const next = s.nextTierPrice === null ? '' : `, then ${money(s.nextTierPrice)}`;
        return line(`${day}: ${left === null ? '' : `${left} ${word} at `}${money(tier.price)}${next}`, `?session=${s.id}`);
      }));
    }).catch(() => {});
</script>
```

Each upcoming date gets its own line, so one snippet covers a whole season of cruises. The reader sees the number and the price next to the trip description, and a click lands in the store with that date selected. A date that has started leaves the counter by itself. If the store does not answer, a plain “Check free seats” link stays on the page.

Before the sale, Tom’s page shows four seats at $100.

<figure><img src="/assets/blog/wolne-miejsca-na-mojej-stronie/en/krok-1-licznik.webp" alt="A cruise page with the counter: 4 seats at $100, then $115" width="936" height="590" loading="lazy" class="phone"></figure>

After the click the buyer sees the same date, already selected, and the same four seats.

<figure><img src="/assets/blog/wolne-miejsca-na-mojej-stronie/en/krok-2-koszyk.webp" alt="Cruise checkout with the date selected, the $100 price and 4 seats left at this price" width="893" height="658" loading="lazy" class="phone"></figure>

After one sale the same page shows three seats, with no change to the code.

<figure><img src="/assets/blog/wolne-miejsca-na-mojej-stronie/en/krok-3-po-zakupie.webp" alt="The same page after the sale: 3 seats at $100, then $115" width="936" height="590" loading="lazy" class="phone"></figure>

## When does the number change?

When a buyer goes to payment, the seat leaves the counter for 30 minutes. After payment it stays taken. If someone gives up, the seat shows again once that time passes. With a bank transfer the seat is held for 48 hours by default, and you can change that in the [transfer settings](https://docs.sellf.app/bank-transfers/). A seat also comes back after a full refund.

## What should you show for each date?

| Situation | What the reader sees | What you set |
|---|---|---|
| Few seats | the number and the price | a seat pool |
| The price goes up | the price now and the next one | two tiers |
| A date with no limit | just the date and the price | empty pool and empty tier seats |
| Sold out | “No seats left” | add the next date |

An empty pool means no limit, so there is nothing to count. The store does not collect sign-ups for a sold-out date alone. The [waitlist](/en/blog/lista-oczekujacych-przed-kursem/) works when you turn off the whole product. A product that is off has no counter: the link stays and leads to the waitlist form, or to a “not found” page without one.

## Watch out for

The counter shows the real number, so do not add your own “last seats” next to it. The number can change while someone reads your page, and checkout decides who gets the seat.

Before you publish the page, buy one seat as a test, reload it and check that the number went down. If you see only the link, check the page address in your store settings and the product address in the second line. After any change in the store, a page reload is enough and the snippet stays as it is.

See [events among Sellf features](/en/#feature-events) and [what is free and what is in Pro](/en/#pricing).
