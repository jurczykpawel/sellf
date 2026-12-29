---
title: "What’s new in Sellf 2026.12.6 for your shop"
keyword: "what’s new in Sellf 2026.12.6"
description: "What’s new in Sellf 2026.12.6: a sale unit waits for the buyer who is paying, access follows the money, and you set the days after a failed renewal."
topic: news
draft: true
cover:
  product: "Stitch guide"
  price: "$19"
  button: "Pay"
  result: "The unit waits"
---

Here is what’s new in Sellf 2026.12.6, released on December 26, 2026: the last sale unit waits for the buyer who is paying, and access follows the money. Every newer Sellf has these changes, so update straight to the [latest version](/en/blog/co-nowego-2026-12-7/).

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-6/film-en.mp4" poster="/assets/blog/co-nowego-2026-12-6/film-en.webp" title="The last sale unit waits for the buyer who is paying"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-6/film-en.webp" src="/assets/blog/co-nowego-2026-12-6/film-en.mp4"></video></noscript>
<figcaption>Zoe confirms the payment with her bank while Mark already sees the regular price. The data is made up, and the payment runs in Stripe test mode.</figcaption>
</figure>

## What’s new in Sellf 2026.12.6, and what do you get?

Six changes, each shown with one situation. The full list is in the [release notes on GitHub](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.6).

### The last unit waits for the person paying

Kate sells a stitch guide on sale with a unit limit. Zoe clicks **Pay** for the last one and confirms it with her bank. Mark opens checkout meanwhile and sees the regular price.

**You** do not sell more cheap units than you planned. **Your buyer** does not lose the price halfway through paying. A coupon with a use limit works the same way, and the unit waits an hour at most. See how to set the limit in [a lower price for the first 50 buyers](/en/blog/pierwsze-50-sztuk-taniej/).

<figure><img src="/assets/blog/co-nowego-2026-12-6/en/zosia-bank.webp" alt="Checkout with the sale price and the bank confirmation window" width="1056" height="2414" loading="lazy" class="phone"></figure>

Mark opens checkout a moment later and sees the regular price.

<figure><img src="/assets/blog/co-nowego-2026-12-6/en/marek-cena.webp" alt="Mark’s checkout with the sold out message and the regular price" width="943" height="895" loading="lazy" class="phone"></figure>

### You choose the days after a failed renewal

Megan’s card did not go through for her knitting club. On a subscription product you set **Access after a failed payment (days)**, from 0 to 90, 14 by default.

**You** know how long you wait for the money. **Your member** has time to add a new card and keeps watching. A membership from scratch is covered in [selling subscriptions](/en/blog/sprzedaz-abonamentu/).

### A refund takes back only what you pay back

A buyer got access for 30 days and bought 30 more before it ended. You refund the second purchase, and the access from the first stays. A full refund of a subscription payment ends the whole subscription instead.

**You** do not work out dates in your head. **Your buyer** has exactly what they paid for. Bank transfers follow the same rule: access comes once the money is booked. See [handling refunds](/en/blog/przyjmowanie-zwrotow/) and [a bank dispute and access](/en/blog/spor-z-bankiem-a-dostep/).

### Remove access and stop the charges

You remove someone from your club. With an active subscription you choose **Stop payments and remove access**.

**You** do not hunt for that subscription in Stripe. **The member** does not keep paying for something they can no longer open. This stops the charges at once and refunds nothing.

### The buyer confirms the details of an order

Someone buys without an account and types an email, a company name and a tax ID. At the first login they see those details and choose **Confirm details** or **These aren’t my details**.

**You** get profile data checked by the owner of the address. **The buyer** never sees someone else’s details at checkout. More in [buying without an account](/en/blog/zakup-bez-zakladania-konta/).

### New licenses after a key change

You sell an app with a license and suspect the signing key has leaked. You replace it, revoke the old one and leave **Send buyers new licenses** ticked.

**You** do not send hundreds of emails by hand. **The buyer** gets a new license in their account, and by email if buyer emails are on. Start with [selling app licenses](/en/blog/sprzedaz-licencji-do-aplikacji/).

## What changes in your daily work?

After a bank transfer, access comes once the payment is booked, in existing shops too. To give it right away, switch on **Grant access when the order is placed**.

Unpaid subscriptions keep access for 14 days by default, including on products you already have. Customer data is better protected in this release.

## How do you update?

1. Update the shop to the latest version with the [update guide](https://docs.sellf.app/ui-upgrades/).
2. Go through the [settings to check after the update](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.6), including the email templates in Supabase.

See [what Sellf does](/en/#features).
