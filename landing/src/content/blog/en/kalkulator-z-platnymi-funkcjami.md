---
title: "Paid features in a free web tool on your website"
keyword: "paid features in a free web tool"
description: "Paid features in a free web tool on your own page: paste the Sellf code, mark the button and buyers get it switched on. The rest stays free for all."
topic: integrations
cover:
  product: "Calculator Pro"
  price: "$15"
  button: "Download quote"
  result: "Quotes for buyers"
draft: true
---

You can add paid features in a free web tool with a snippet from Sellf: paste it on your page and mark the paid button. Buyers get it switched on. Everyone else uses the free part and sees where to buy the rest.

<figure class="film">
<player-stack src="/assets/blog/kalkulator-z-platnymi-funkcjami/film-en.mp4" poster="/assets/blog/kalkulator-z-platnymi-funkcjami/film-en.webp" title="A free calculator with a paid button"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/kalkulator-z-platnymi-funkcjami/film-en.webp" src="/assets/blog/kalkulator-z-platnymi-funkcjami/film-en.mp4"></video></noscript>
<figcaption>A price calculator on a sample page, with made-up data.</figcaption>
</figure>

## How do you add paid features in a free web tool?

An example. Mark is a carpenter and has a furniture price calculator on his website that other carpenters use. Working out a price is free. The ready quote for a client goes to those who bought “Calculator Pro” for $15.

1. He adds a “Calculator Pro” product priced at $15 in Sellf and puts the calculator link in its content.
2. He adds the start of his page address, such as `https://marksfurniture.com`, to the addresses his store allows (`SELLF_EMBED_ALLOWED_ORIGINS`). When installing the store he also sets `LOGINWALL_SECRET`, as in the [installation guide](https://docs.sellf.app/deployment-vercel-netlify/).
3. In the product menu he chooses **Generate gating snippet**, clicks **Copy Code** and pastes it in the `<head>` of the calculator page.

<figure><img src="/assets/blog/kalkulator-z-platnymi-funkcjami/en/krok-1-kod.webp" alt="The window with the code to paste in the head of the calculator page" width="931" height="806" loading="lazy" class="phone"></figure>

4. He marks the paid button. In place of `calculator-pro` he puts the end of his product address:

```html
<div data-sellf-product="calculator-pro">
  <div data-no-session><a href="https://yourshop.com/en/p/calculator-pro">Get Pro</a></div>
  <div data-no-access><a href="https://yourshop.com/en/p/calculator-pro">Get Pro</a></div>
</div>
<button data-sellf-feature="calculator-pro">Download quote</button>
```

## What does a carpenter see on the page?

A guest works out a price without signing in. In the example materials cost $400 and the work is 12 hours at $45. That makes $940. The **Download quote** button is locked, with a link to buy above it.

<figure><img src="/assets/blog/kalkulator-z-platnymi-funkcjami/en/krok-2-gosc.webp" alt="The calculator for a guest: $940, the Download quote button locked" width="936" height="821" loading="lazy" class="phone"></figure>

Emma, also a carpenter, pays by card and confirms her address with the link in the email. Back on the page, the button works.

<figure><img src="/assets/blog/kalkulator-z-platnymi-funkcjami/en/krok-3-oferta.webp" alt="The quote for a client for $940 after clicking Download quote" width="888" height="401" loading="lazy" class="phone"></figure>

## What happens on the page before and after the purchase?

On the first visit the page shows for a moment, passes through the shop and comes back. A guest does not have to sign in.

After payment a refresh alone is not enough. The button switches on once Emma clicks the link in the email and returns to the calculator.

The calculator opens together with the shop. When the shop is down, the calculator page does not open either, free part included. So pick a reliable server for the shop.

## What should you know before you sell it?

The lock works in the browser, so a technical person can get around it. Anything only a buyer should get, such as a ready spreadsheet or a file, add as material in the product. When the paid feature runs on your server, a developer checks access on the server, with ready examples in the same window under **Advanced: server-side verification**.

## What to give away and what to sell?

The free part solves one small problem completely. A carpenter who bought nothing still has the price and can pass it to the client in their own way. Three examples:

- price calculator: working out the price is free, the ready quote is paid,
- meal plan generator: one day is free, the whole week is paid,
- language level test: the result is free, the study plan is paid.

The sums, as an example: 40 people buy at $15, which is $600 before Stripe fees.

To close a whole page instead of one button, see [a members only page](/en/blog/blokada-tresci-na-stronie/). If you sell a desktop program with a key, see [selling licences for an app](/en/blog/sprzedaz-licencji-do-aplikacji/). Also check [what Sellf gives you free and in Pro](/en/#pricing).
