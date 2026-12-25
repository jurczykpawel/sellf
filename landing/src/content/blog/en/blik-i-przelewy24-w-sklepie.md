---
title: "Does Stripe accept BLIK? Add it to your own store"
keyword: "does stripe accept blik"
description: "Does Stripe accept BLIK in your own store? Yes: turn it on once, price in złoty, and see what it costs next to cards and Przelewy24 at 49 and 199 zł."
topic: products
cover:
  product: "Crochet pattern"
  price: "49 zł"
  field: "BLIK code"
  button: "Pay with BLIK"
  result: "Paid"
draft: true
---

Does Stripe accept BLIK in your own store? Yes, you turn BLIK on once in your Stripe account, and in Sellf you only check that buyers see it at checkout. The money goes straight to you.

<figure class="film">
<player-stack src="/assets/blog/blik-i-przelewy24-w-sklepie/film-en.mp4" poster="/assets/blog/blik-i-przelewy24-w-sklepie/film-en.webp" title="BLIK at the checkout of a Sellf store"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/blik-i-przelewy24-w-sklepie/film-en.webp" src="/assets/blog/blik-i-przelewy24-w-sklepie/film-en.mp4"></video></noscript>
<figcaption>Choosing payment methods and a BLIK purchase, with made-up data.</figcaption>
</figure>

## How does Stripe accept BLIK in your store?

An example: Hannah sells crochet patterns to customers in Poland for 49 zł. BLIK is the Polish way to pay with a six-digit code from a banking app. A buyer is standing in a queue with no card at hand, only a phone. Hannah sets it up like this:

1. In Stripe she opens **Settings → Payment methods** and turns on BLIK, and Przelewy24 if she wants it.
2. She prices the product in Sellf in złoty, because BLIK shows only for such a price.
3. In Sellf she opens **Settings → Payments → Payment Method Configuration** and keeps the **Automatic** mode. Stripe shows each buyer the methods that fit.

Only the main store administrator sees this screen. When the checkout offers too much, Klarna for example, Hannah picks the **Custom** mode. She ticks **BLIK** and **Card**, sets the order and clicks **Save Configuration**.

<figure><img src="/assets/blog/blik-i-przelewy24-w-sklepie/en/krok-1-metody.webp" alt="Custom mode with Card and BLIK ticked" width="797" height="800" loading="lazy" class="phone"></figure>

Then the buyer opens the checkout, picks BLIK, types the six digits from the banking app and confirms on the phone. They need no account in your store first: see [checkout without an account](/en/blog/zakup-bez-zakladania-konta/).

<figure><img src="/assets/blog/blik-i-przelewy24-w-sklepie/en/krok-2-kasa.webp" alt="Checkout with BLIK selected and a field for the six-digit code" width="797" height="900" loading="lazy" class="phone"></figure>

## What do BLIK, cards and Przelewy24 cost?

Stripe takes a fee from each successful payment, with no monthly charge. Rates from the [local payment methods pricing](https://stripe.com/en-pl/pricing/local-payment-methods) and [Stripe pricing](https://stripe.com/en-pl/pricing) for a Polish account, checked on 25 December 2026: BLIK 1.6% plus 1 zł, standard European card 1.5% plus 1 zł, Przelewy24 1.9% plus 1 zł. Stripe says BLIK has more than 65% of e-commerce payments in Poland.

| Price | BLIK | European card | Przelewy24 |
|---|---|---|---|
| 49 zł | 1.78 zł | 1.74 zł | 1.93 zł |
| 199 zł | 4.18 zł | 3.99 zł | 4.78 zł |

At 49 zł the gap between BLIK and a card is 0.04 zł. Sellf adds no commission of its own.

## What to know before turning it on

- BLIK works only in złoty, Przelewy24 in złoty and euro. Buyers paying in another currency use a card, for example.
- Your business does not have to be Polish: Stripe offers BLIK to accounts in the US, Canada, the UK, most of the EU and several other countries, and the price just has to be in złoty.
- The smallest BLIK payment is 2 zł. For a cheaper product keep cards too.
- Przelewy24 asks for your company details, terms, returns policy and privacy policy on your website. Prepare them before turning it on.
- Stripe does not accept some trades on Przelewy24, vocational training for example. If you sell courses, treat Przelewy24 as an extra and start with BLIK and cards.
- Przelewy24 does not work for subscriptions.
- A BLIK refund usually reaches the buyer within two hours, Przelewy24 within three business days. You refund from the panel, as with a card.

Stripe describes the rules for [BLIK](https://docs.stripe.com/payments/blik) and [Przelewy24](https://docs.stripe.com/payments/p24).

Want your buyer to pay online instead of sending a bank transfer? See [replacing a transfer with a payment](/en/blog/przelew-zaplac-online/). When a company buys and needs an invoice, the store can do a [company lookup by VAT number](/en/blog/faktura-po-nipie/).

Now Hannah has two choices at checkout, and her buyer with a phone does not dig through a bag for a card. See [what Sellf gives you free and in Pro](/en/#pricing).
EOG
