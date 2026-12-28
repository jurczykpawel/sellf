---
title: "Stripe test cards: a dry run before you launch"
keyword: "stripe test cards"
description: "Stripe test cards for a dry run before launch: Test Funnel, four card numbers, the email, access, the refund, and what to check before you start selling."
topic: products
cover:
  product: "Weekly planner"
  price: "$9"
  button: "Pay"
  result: "Just a test"
draft: true
---

Stripe test cards let you buy from your own shop without a single cent moving. Connect a Stripe test key, pay with 4242 4242 4242 4242 and see what your customer will see: the email and the access. Think of it as a dress rehearsal before the premiere.

<figure class="film">
<player-stack src="/assets/blog/test-zakupu-przed-startem/film-en.mp4" poster="/assets/blog/test-zakupu-przed-startem/film-en.webp" title="A dry run purchase in Emma’s shop"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/test-zakupu-przed-startem/film-en.webp" src="/assets/blog/test-zakupu-przed-startem/film-en.mp4"></video></noscript>
<figcaption>Test Funnel, a dry run on a phone, the row in Payments and a refund, with made-up data.</figcaption>
</figure>

## How to use Stripe test cards before launch

Example: Emma opens sales of her $9 weekly planner tomorrow and fears the first customer will pay and get nothing. She does two rehearsals.

**The quick one, a few seconds.** In **Products** she opens the product menu and clicks **Test Funnel**. She sees the checkout with a **FUNNEL TEST** bar and a **Pay (simulation)** button. If the product has an offer after purchase, she sees that too. Nothing is paid and no access is granted, and only you as the administrator can open this preview.

<figure><img src="/assets/blog/test-zakupu-przed-startem/en/krok-1-lejek.webp" alt="Planner checkout with the FUNNEL TEST bar and the Pay (simulation) button" width="854" height="631" loading="lazy" class="phone"></figure>

**The full one.** Here you walk the whole customer path:

1. The shop has to run in test mode (Stripe calls it a sandbox). The test key set on the server at installation decides that, so pasting a test key in the settings alone does not switch it. The [quick start](https://docs.sellf.app/quick-start/) shows how.
2. Open the product page on your phone, or in a browser where you are not signed in as the seller.
3. Enter your second email address and pay with 4242 4242 4242 4242. Expiry: any future date, for example 12/34. CVC: any three digits.
4. Open the email with the sign-in link and check that you can see the planner.
5. In the panel open **Payments**: the purchase shows **Completed**.
6. Click **Refund**, pick a reason and **Full refund**.

<figure><img src="/assets/blog/test-zakupu-przed-startem/en/krok-2-karta.webp" alt="Checkout on a phone with the test card 4242 4242 4242 4242 filled in" width="888" height="482" loading="lazy" class="phone"></figure>

## Four Stripe test cards worth keeping at hand

| What you check | Card number | What should happen |
|---|---|---|
| The purchase works | 4242 4242 4242 4242 | payment goes through, the email arrives, access is there |
| The bank declines the card | 4000 0000 0000 0002 | a decline message, no access |
| Not enough funds | 4000 0000 0000 9995 | an insufficient funds message, no access |
| The bank asks for confirmation (3D Secure) | 4000 0000 0000 3220 | a confirmation window, and the purchase after you approve |

Test cards work only with a test key ([Stripe’s list](https://docs.stripe.com/testing)). Do not use a real card for rehearsals, because Stripe forbids it.

## What to check before you open sales

- The price on the page and at checkout is the one you want.
- The shop name shows where the customer looks for it, for example in the product description.
- The email with the link arrives, even if it went to spam.
- The planner opens on a phone.
- A declined card shows a clear message.
- The refund works.
- The shop is switched to the live key.

A test payment carries a **Test** badge in the list and stays out of your sales total. The refund is there so you go through it once calmly, before a customer asks for one. Afterwards switch the shop to the live key and add a webhook for it. For the key itself, see [the Stripe restricted key](/en/blog/klucz-stripe-z-ograniczeniami/).

Refunds are covered in [refunding an online course](/en/blog/przyjmowanie-zwrotow/). If a customer pays and something is missing, see [customer paid but no access](/en/blog/klient-zaplacil-i-nie-ma-dostepu/). See also [what Sellf does](/en/#features).
