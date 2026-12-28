---
title: "How to sell software licenses without manual keys"
keyword: "how to sell software licenses"
description: "How to sell software licenses in Sellf: turn on a key for the product, the buyer sees it after paying, and your program checks whether it is valid."
topic: integrations
cover:
  product: "PRO plugin"
  price: "$49"
  field: "key after purchase"
  button: "Buy license"
  result: "Key at once"
draft: true
---

How to sell software licenses without copying keys from a spreadsheet: turn on a key for the product, and the buyer sees it after paying. Your program checks whether the key is valid. This post covers issuing keys, not tax.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-licencji-do-aplikacji/film-en.mp4" poster="/assets/blog/sprzedaz-licencji-do-aplikacji/film-en.webp" title="Selling software licenses in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-licencji-do-aplikacji/film-en.webp" src="/assets/blog/sprzedaz-licencji-do-aplikacji/film-en.mp4"></video></noscript>
<figcaption>From turning on the key in the product to the key on the buyer’s phone, with made-up data.</figcaption>
</figure>

## How to sell software licenses without sending keys by hand?

Mark built a booking plugin and sells it for $49. Today he copies a key from a spreadsheet into an email after every payment. In Sellf he sets it up once, and keys are issued on their own.

Issuing keys needs a Sellf license on the **Pro** plan.

1. Open **Settings → License**, find **License signing key** and click **Generate key**. You do this once for the whole shop.
2. Edit the product, then **What the buyer gets** and the **License key** section. Tick **Issue a license key on purchase**.
3. Type `pro` in **License tier** and 365 in **Validity (days)**. The program reads the tier to know which features to turn on. Leave the days empty if the key should never expire.
4. Teach the program to check the key. A developer pastes the ready file from the [documentation](https://docs.sellf.app/license-integration/), or gives an AI agent the ready prompt from the same page.

<figure><img src="/assets/blog/sprzedaz-licencji-do-aplikacji/en/krok-1-klucz.webp" alt="The License key section with issuing ticked, tier pro and validity 365 days" width="802" height="878" loading="lazy" class="phone"></figure>

## What the buyer sees after paying

A buyer without an account clicks the sign-in link in the email. On the product page they see **License Key**, the **Valid** status, the date next to “Expires” and a **Copy** button. They copy the key and paste it into the plugin.

The key can also arrive by email. Turn on **Send buyer emails through Supabase** under **Settings → Store → Buyer emails**.

<figure><img src="/assets/blog/sprzedaz-licencji-do-aplikacji/en/krok-2-strona.webp" alt="The product page on a phone with a license key, Valid status and a Copy button" width="936" height="1013" loading="lazy" class="phone"></figure>

## What happens to the key later

| What happens | What happens to the key |
|---|---|
| Purchase | the buyer gets the key at once |
| A year passes | status **Expired** and a **Renew license** button |
| Full refund | status **Revoked** |
| Partial refund | the key keeps working |

After a year the buyer clicks **Renew license**, pays and gets a new key with a new date.

The key also stops working after an order is cancelled or a subscription ends, and it is paused during a bank dispute. The program learns about it when it next checks the key online. And if the program never checks the key, the key alone blocks nothing. So before you launch, buy a license as a test, paste the key into the program and check that it unlocks.

## How much is left from a $49 license?

This is an example, not a customer result. Sellf takes no commission. For a standard US card Stripe takes 2.9% plus 30¢ ([Stripe pricing](https://stripe.com/pricing), checked on 25 December 2026). On $49 that is $1.72, so Mark keeps $47.28, before tax and server costs.

## When you do not need a key

A key suits a program, plugin or template that can check it. If you sell ready files, [selling files and ebooks](/en/blog/sprzedaz-plikow-i-ebookow/) is enough. If access should last a month, see [time-limited access](/en/blog/dostep-na-czas/). Comparing with another platform? Read about an [alternative to Lemon Squeezy](/en/blog/alternatywa-dla-lemon-squeezy/). And [here is more about license keys in Sellf](/en/#feature-licenses).
