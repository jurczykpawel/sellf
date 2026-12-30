---
title: "A weekend sale on one of three course tiers"
keyword: "weekend sale"
description: "Run a weekend sale in Sellf: lower one of three tiers until Sunday, show the old and new price on the choice page and let the price go back by itself."
topic: funnels
draft: true
cover:
  product: "Course with exercises"
  price: "$69"
  button: "Select"
  result: "Until Sunday"
---

A weekend sale on one tier takes two fields on the middle product: **Sale Price** and **Sale Ends**. The link to your options stays the same. Buyers see the old price, the new one and the end time right away.

<figure class="film">
<player-stack src="/assets/blog/promocja-jednego-pakietu/film-en.mp4" poster="/assets/blog/promocja-jednego-pakietu/film-en.webp" title="A weekend sale on the middle tier"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/promocja-jednego-pakietu/film-en.webp" src="/assets/blog/promocja-jednego-pakietu/film-en.mp4"></video></noscript>
<figcaption>Jake switches the sale on and a buyer picks a tier on a phone. The data is made up, and the payment runs in Stripe test mode.</figcaption>
</figure>

## How do you run a weekend sale on one tier?

Example: Jake sells [three versions of a course under one link](/en/blog/trzy-warianty-cenowe/): the course alone for $49, the course with exercises for $89 and the course with a 1:1 call for $199. From Friday to Sunday the middle one should cost $69.

1. On Friday he opens **Products** and edits the course with exercises.
2. In **Sales and settlement** he types 69 in **Sale Price**.
3. In **Sale Ends** he picks Sunday, 8 PM.
4. He clicks **Update Product**.

<figure><img src="/assets/blog/promocja-jednego-pakietu/en/krok-1-pola.webp" alt="The Sale Price 69 and Sale Ends fields on the product" width="922" height="557" loading="lazy" class="phone"></figure>

There is no start field, so the new price works as soon as you save. Switch it on on Friday. You type the end time in your own time. The choice page shows it in the buyer’s time zone, and checkout shows it marked UTC.

## What does the buyer see?

On the same link the middle option shows $89 crossed out, $69 and **Sale ends** with a date and time.

<figure><img src="/assets/blog/promocja-jednego-pakietu/en/krok-2-wybor.webp" alt="Choice page on a phone with $89 crossed out, $69 and the end time" width="926" height="2808" loading="lazy" class="phone"></figure>

After **Select**, checkout shows the same $69.

<figure><img src="/assets/blog/promocja-jednego-pakietu/en/krok-3-kasa.webp" alt="Checkout asking for $69" width="1006" height="1392" loading="lazy" class="phone"></figure>

After the end time the $89 price is back without your help. A page opened earlier keeps showing the sale until it is reloaded, but a buyer who clicks **Select** after the end sees $89 at checkout.

## What should you set in each case?

| What I want | What I set | What the buyer sees |
|---|---|---|
| A weekend with an end | **Sale Price** and **Sale Ends** | the old price crossed out and the end date |
| The first 20 buyers | **Sale Price** and **Quantity Limit** 20 | the old price crossed out and “Only … left at this price!” |
| A weekend and a limit | **Sale Price**, **Sale Ends** and **Quantity Limit** | date and counter, whichever comes first wins |
| Cheaper only for newsletter readers | [a coupon with an end date](/en/blog/kody-rabatowe-na-premiere/) | the discount at checkout after the link with the code |

A coupon lowers the sale price too, so pause your codes for the weekend if you do not want both. A unit limit on a single product is covered in [a lower price for the first 50 buyers](/en/blog/pierwsze-50-sztuk-taniej/).

## Does it pay off?

Example: on every $69 sale Jake takes $20 less. If he usually sells 10 courses with exercises over a weekend, that is $890. At $69 he needs 13 sales to break even, because 12 make $828 and 13 make $897. This leaves out tax and fees.

## What to watch out for

- At $69 the middle tier is $20 above the $49 one. If it cost almost the same as the cheap one, the cheap one would stop selling.
- Someone who paid $89 last week may ask about the difference. Plan your answer first.
- The date in your announcement should match the one in the product, for example: “Until Sunday 8 PM the course with exercises costs $69 instead of $89. Same link as always”.
- Before you announce it, check your own lowest price of the last 30 days.

See [what Sellf gives you free and in Pro](/en/#pricing).
