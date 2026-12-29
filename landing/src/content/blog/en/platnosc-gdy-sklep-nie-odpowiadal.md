---
title: "Payment succeeded but order missing: where to look"
keyword: "payment succeeded but order missing"
description: "Payment succeeded but order missing? See what Payments shows after a price change or a short outage, and when the list to decide appears in Sellf."
topic: payments
draft: true
cover:
  product: "Proposal template"
  price: "$30"
  button: "Pay"
  result: "Order is there"
---

Payment succeeded but order missing? Look in **Payments**. You can change a price at any time: a buyer already at payment pays the price they saw, and the order is saved as usual.

If something does not add up, the shop shows that payment at the top of this page and waits for your decision.

<figure class="film">
<player-stack src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/film-en.mp4" poster="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/film-en.webp" title="A price change during a payment"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/film-en.webp" src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/film-en.mp4"></video></noscript>
<figcaption>Mark changes the price while Olivia is already paying. Data and prices are made up.</figcaption>
</figure>

## Payment succeeded but order missing: what happens after a price change?

Example: Mark sells a proposal template for $30. Olivia opens the checkout and types in her card. Meanwhile Mark lowers the price to $25.

<figure><img src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/en/kasa-120.webp" alt="Client checkout with the template price of $30" width="924" height="1066" loading="lazy" class="phone"></figure>

Olivia’s checkout still says $30, while Mark’s panel already has the new price.

<figure><img src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/en/nowa-cena.webp" alt="The product price field changed to $25" width="941" height="965" loading="lazy" class="phone"></figure>

Olivia pays $30. In **Payments** Mark sees an ordinary order with the status **Completed**, and she has access.

<figure><img src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/en/zamowienie-120.webp" alt="Completed client order for $30 in Payments" width="1440" height="196" loading="lazy"></figure>

Want to give back the $5 difference? Next to the order in **Payments** click **Refund**, enter 5 in **Refund amount (USD)** and confirm **Refund $5.00**. A partial refund keeps the access.

To find such an order, open **Payments** and type the buyer’s email in the **Search** field. The status **Completed** means the money is there and the order is saved. In the details you see the product and the amount, which is what a buyer usually asks about.

## When the shop was briefly down

Stripe sends the payment message again, so the order arrives by itself. In live mode it keeps trying for up to three days ([Stripe documentation](https://docs.stripe.com/webhooks), as of 29.12.2026). Does the buyer write sooner? Find the payment in Stripe. If it is there, you can give access by hand right away.

## When does the list to decide appear?

Rarely. At the top of **Payments** you then see paid payments with a reason. An entry with an order link means the money is recorded and the buyer has access. Without a link the shop gave nothing.

| What you see | When it happens | What you do |
|---|---|---|
| **Product deleted** | the product was permanently deleted while the buyer paid (ordinary removal of a sold product archives it, and they still get it) | refund in Stripe; a full refund removes the entry |
| **Coupon not counted** | a one-per-person code used a second time with the same email | with a link: keep or refund; without: refund or give access by hand |
| **Price changed during payment** | a limited promotion: the last unit went before the payment was confirmed, or the promotion ended while the buyer was paying | with a link: keep or refund; without: refund or give access by hand |
| **Order details do not match** | Stripe charged a different amount than the saved order | higher: keep or refund; lower: refund or give access by hand |

After you decide, click **Mark as decided**. When everything adds up there is no list.

You do not need to watch the list separately. If something lands on it, you see it as soon as you open **Payments**. Each entry shows the buyer, the amount, the product and the reason, so you know right away whom to talk to.

## A tip for calm changes

Change prices whenever you like. For bigger clean-ups turn on maintenance mode. If a buyer paid and cannot reach the product, [this guide](/en/blog/klient-zaplacil-i-nie-ma-dostepu/) helps. See also [how to handle refunds](/en/blog/przyjmowanie-zwrotow/) and [Sellf features](/en/#features).
