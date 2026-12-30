---
title: "What’s new in Sellf 2026.11.0 for your shop"
keyword: "what’s new in Sellf 2026.11.0"
description: "What’s new in Sellf 2026.11.0: bank transfers with a deadline, event seats, participants after payment, an affiliate program and partial refunds."
topic: news
draft: true
cover:
  product: "Workshop, 3 seats"
  price: "$150"
  button: "Refund $50"
  result: "You see what went back"
---

Here is what’s new in Sellf 2026.11.0, released on November 12, 2026: companies can pay by bank transfer, you sell event seats, and you can refund part of a payment. Every newer Sellf has these changes, so update straight to the [latest version](/en/blog/co-nowego-2026-12-7/).

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-11-0/film-en.mp4" poster="/assets/blog/co-nowego-2026-11-0/film-en.webp" title="A refund for one of three workshop seats"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-11-0/film-en.webp" src="/assets/blog/co-nowego-2026-11-0/film-en.mp4"></video></noscript>
<figcaption>A company bought three seats, and Olivia refunds one of them. The data is made up, and the payment runs in Stripe test mode.</figcaption>
</figure>

## What’s new in Sellf 2026.11.0, and what do you get?

Six changes, each shown with one situation. The text describes how they work today. The full list is in the [release notes on GitHub](https://github.com/jurczykpawel/sellf/releases/tag/v2026.11.0).

### A company pays by bank transfer

A company orders a seat and does not want to pay by card. You switch on **Traditional bank transfer**, and it gets the account details and a deadline. For an event, if it does not pay in time, the seat goes back on sale by itself. You can still accept a late transfer.

**You** do not hold seats for someone who is not paying. **Your buyer** can click **Pay online** instead of sending a transfer. See [bank transfer and invoice for a company](/en/blog/przelew-i-faktura-dla-firmy/) and [paying online instead](/en/blog/przelew-zaplac-online/).

### Workshop seats and names later

You run a workshop for thirty people. You set the dates, the number of seats and price tiers, and once the seats are gone nobody can buy more. A company can pay right away and add the participants later through a link in an email.

**You** do not count seats in a spreadsheet. **Your buyer** does not wait to pay until every name is in. See [selling workshop seats](/en/blog/sprzedaz-miejsc-na-warsztaty/) and [participants added after the purchase](/en/blog/uczestnicy-dopisani-po-zakupie/).

### Ready-made storefront templates

You want your shop to look like your own site, not a list of products. You pick a template, arrange the sections and preview before publishing. Storefront templates need Pro. A single [product sales page](/en/blog/strona-sprzedazowa-bez-kodowania/) is free to publish.

**You** need no developer. **Your buyer** sees at once what they get and what it costs.

### An affiliate program

Kate recommends your course to friends. You give her a code, and the shop records the commission for purchases with that code.

**You** see who is owed what and pay by transfer. **Your partner** sees their commissions in their account. See [setting up an affiliate program](/en/blog/program-partnerski/).

### Where the buyer came from

You share a link in your newsletter and under a video. The order and the **Sales sources** report show which link brought the sale.

**You** know where it pays to post. **Your buyer** buys as usual. More in [where your buyers come from](/en/blog/skad-przychodza-kupujacy/).

### Refunding part of the amount

A company bought three workshop seats and one person drops out. Olivia opens **Payments**, clicks **Refund** and enters $50, one third of the amount. The order shows how much went back and how much is left.

**You** keep no side notes about refunds. **Your buyer** gets the money back to the card, and the rest of the order stays. Note that a partial refund does not free a seat. All three seats and the access stay.

<figure><img src="/assets/blog/co-nowego-2026-11-0/en/krok-1-zwrot.webp" alt="Refund window with Customer Request and $50 entered" width="936" height="1123" loading="lazy" class="phone"></figure>

The order details show how much went back and how much is left.

<figure><img src="/assets/blog/co-nowego-2026-11-0/en/krok-2-zamowienie.webp" alt="Details of the partially refunded order with the refunded and remaining amounts" width="936" height="259" loading="lazy" class="phone"></figure>

After the refund the session still has three seats sold.

<figure><img src="/assets/blog/co-nowego-2026-11-0/en/krok-3-miejsca.webp" alt="The workshop session after the refund: three seats still sold" width="859" height="365" loading="lazy" class="phone"></figure>

More on refunds: [handling refunds](/en/blog/przyjmowanie-zwrotow/).

## How do you get to 2026.11.0 or newer?

1. Update straight to the latest version with the [update guide](https://docs.sellf.app/ui-upgrades/).
2. Running 2026.10.6 or older? Install 2026.11.0 first, then the latest. The [deployment guide](https://docs.sellf.app/deployment/) shows how.

See [what Sellf does](/en/#features).
