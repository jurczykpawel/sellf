---
title: "Stripe chargeback: what happens to course access"
keyword: "stripe chargeback"
description: "A Stripe chargeback step by step: Sellf pauses access on its own, you answer in Stripe before the deadline, and after a win money and access return."
topic: products
cover:
  product: "Embroidery course"
  price: "$49"
  button: "Dispute in Stripe"
  result: "Access returns after a win"
draft: true
---

When you sell a course with Sellf, a Stripe chargeback, or bank dispute, pauses the buyer’s access on its own. You answer in Stripe before the deadline. If the bank sides with you, the money and the access come back.

<figure class="film">
<player-stack src="/assets/blog/spor-z-bankiem-a-dostep/film-en.mp4" poster="/assets/blog/spor-z-bankiem-a-dostep/film-en.webp" title="A bank dispute and access to a course"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/spor-z-bankiem-a-dostep/film-en.webp" src="/assets/blog/spor-z-bankiem-a-dostep/film-en.mp4"></video></noscript>
<figcaption>A disputed order, the buyer’s page and access after a win, in Stripe test mode.</figcaption>
</figure>

## Stripe chargeback: what should you do?

Example: Grace sells an embroidery course for $49. Emily bought it and then disputes the payment with her bank. It happens, and there is a simple order to follow.

1. **Read the message from Stripe.** It gives the reason and the deadline for your answer, usually 7 to 21 days.
2. **Check the order in Sellf.** In **Payments**, on the **Orders** tab, it shows **Disputed**. On the course page Emily sees **Access paused until the payment is resolved**, and in **My Purchases** it says **Payment disputed**.
3. **Write to Emily.** Sometimes a buyer simply did not recognize the charge on the statement.
4. **Answer in Stripe.** Send your evidence: the purchase confirmation, the access date and the offer description. You can also accept the dispute. You send your answer once, so gather everything before you click.

That is your part. Emily’s bank decides, and when the decision arrives, access sets itself. The first decision usually comes 2 to 3 months after the dispute opened.

<figure><img src="/assets/blog/spor-z-bankiem-a-dostep/en/krok-1-zamowienie.webp" alt="Orders tab with an order marked Disputed" width="1440" height="600" loading="lazy"></figure>

<figure><img src="/assets/blog/spor-z-bankiem-a-dostep/en/krok-2-kupujacy.webp" alt="Course page with the message Access paused until the payment is resolved" width="936" height="1200" loading="lazy" class="phone"></figure>

## What happens to the money and access?

| What happens | Money | Access |
|---|---|---|
| Dispute opened | Stripe takes the amount from your balance | paused |
| Dispute won | the amount comes back to you | returns |
| Dispute lost | the amount stays with the buyer | ends |
| Bank inquiry closed without a dispute | stays with you | returns |

For a card payment, Stripe charges a [dispute fee from its price list](https://stripe.com/pricing), and it usually does not come back.

A bank inquiry is a question about a payment before a dispute exists. Access is paused then too, and a good answer often settles the matter.

If you remove the access yourself in the meantime, a win does not bring it back. A license key for an app is also paused during the dispute.

## How is a dispute different from a refund?

You give a refund, at the buyer’s request. A buyer opens a dispute at the bank, and then the bank decides. When you can see someone wants their money back, a quick refund is often easier than waiting for a dispute: no dispute fee and no evidence to collect. Once a dispute is open, you cannot refund that payment. To let buyers ask for one, see [refund policy for digital products](/en/blog/przyjmowanie-zwrotow/).

The best protection is a clear description of what people buy and a quick reply to their email.

## Keep in mind before your first dispute

Sellf learns about a dispute from Stripe. A new installation has this set up; on an older one check the [list of events](https://docs.sellf.app/webhooks/). Sellf does not send evidence to the bank or track the deadline: you do that in Stripe.

If a buyer says they paid and got nothing, start with what to do when a [customer paid but has no access](/en/blog/klient-zaplacil-i-nie-ma-dostepu/). For payment methods in Poland, see [BLIK with Stripe](/en/blog/blik-i-przelewy24-w-sklepie/). Check [what Sellf does](/en/#features).
