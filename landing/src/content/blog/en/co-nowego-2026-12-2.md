---
title: "What’s new in Sellf 2026.12.2 for your shop"
keyword: "what’s new in Sellf 2026.12.2"
description: "What’s new in Sellf 2026.12.2 and nearby releases: sign-in from work email, refunds, a repeatable sale and history moved from your old shop."
topic: news
cover:
  product: "Crochet course"
  price: "$39"
  button: "Get the deal"
  result: "The sale starts over"
draft: true
---

Here is what’s new in Sellf 2026.12.2 and nearby releases: buyers with work email sign in without trouble, you can repeat a sale and move your sales history. 2026.12.1 came out on 14 December, 2026.12.2 and 2026.12.3 on 19 December 2026. A [newer Sellf](/en/blog/co-nowego-2026-12-7/) has these too, so update straight to the latest.

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-2/film-en.mp4" poster="/assets/blog/co-nowego-2026-12-2/film-en.webp" title="A second sale after resetting the counter"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-2/film-en.webp" src="/assets/blog/co-nowego-2026-12-2/film-en.mp4"></video></noscript>
<figcaption>Martha resets the counter and buyers see the lower price again. The data is made up.</figcaption>
</figure>

## What’s new in Sellf 2026.12.2 for a shop owner?

The full list is in the release notes on GitHub: [2026.12.1](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.1), [2026.12.2](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.2) and [2026.12.3](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.3). Below is what you will notice day to day.

### Start a sale again with one button

Example: two months ago Martha sold 50 crochet courses for $39 and wants to run the sale again. In the product she sees **Sold at Sale Price** and clicks **Reset counter**.

**You** have 50 units at the lower price again, without creating a new product. **The buyer** sees the lower price and how many units are left. We describe the first sale in [a price for the first 50 buyers](/en/blog/pierwsze-50-sztuk-taniej/).

<figure><img src="/assets/blog/co-nowego-2026-12-2/en/krok-1-licznik.webp" alt="The Sold at Sale Price field showing 50 of 50 with a Reset counter button" width="922" height="298" loading="lazy" class="phone"></figure>

After the click and a confirmation, the counter shows zero and the limit starts again.

<figure><img src="/assets/blog/co-nowego-2026-12-2/en/krok-2-wyzerowany.webp" alt="Message confirming that the sale counter was reset" width="922" height="355" loading="lazy" class="phone"></figure>

The course page shows $39 and 50 units again.

<figure><img src="/assets/blog/co-nowego-2026-12-2/en/krok-3-znowu-promocja.webp" alt="Course page with $50 crossed out, $39 and 50 units left at this price" width="854" height="566" loading="lazy" class="phone"></figure>

### Sign-in links work with work email

A work email filter may open the link first, and the buyer still signs in. In another browser they see a **Sign in** button and press it.

**You** get fewer emails about an expired link. **The buyer** reaches the content the first time. See [sign-in links in work email](/en/blog/maile-logowania-w-firmowej-poczcie/).

### Refunds: any amount, and bank transfers

When you approve a refund request, you can type another amount, such as half. If the buyer paid by bank transfer, you send the money from your bank and record the refund in the panel.

**You** keep the whole history in one place. **The buyer** gets what you agreed. See how to turn requests on in [course refunds](/en/blog/przyjmowanie-zwrotow/).

### Unsaved changes and the field to fix

You edit a product and close the browser tab by mistake. The browser asks first. At checkout, when something is missing, the buyer lands right on that field.

**You** keep the text you typed. **The buyer** finishes faster.

### History from your old shop

You move to Sellf and want your orders, customers and their access with you. You can do it through the API or with an AI agent, and undo a batch that went wrong. See the [import guide](https://docs.sellf.app/import-history/).

**You** see old orders next to new ones. **The buyer** keeps what they bought.

### A new Stripe key without setting up again

You swap your Stripe key for a new one from the same account. Payment notifications keep working. See [which restricted key to use](/en/blog/klucz-stripe-z-ograniczeniami/).

**You** do less work when you swap. **The buyer** notices nothing.

## What do your buyers get?

- They sign in even when a work filter checks their mail.
- Checkout takes them straight to what needs fixing.
- They get the refund amount you agreed.
- They keep their purchases when your shop moves.

## What changes in your daily work?

After updating to 2026.12.2, a shop with a restricted Stripe key shows a banner asking you to check its permissions again. Do it once. Coupon statistics also show each currency separately.

## How do you update?

Update straight to the latest version with the [update guide](https://docs.sellf.app/ui-upgrades/). Read the notes in the post about the [newer Sellf](/en/blog/co-nowego-2026-12-7/). See [what Sellf does](/en/#features).
