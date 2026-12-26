---
title: "Stripe restricted key: what to give your store"
keyword: "stripe restricted key"
description: "Stripe restricted key or secret key for your store: what each one can do, how to create the restricted one, paste it into Sellf and replace it later."
topic: products
cover:
  product: "A key for the store"
  price: "13 rows"
  button: "Save the key"
  result: "No payouts"
draft: true
---

You do not have to give your store the key to your whole account. In Stripe you create a restricted key, a key with only what the store needs. It can take a payment and issue a refund, but it cannot pay money out of your account.

<figure class="film">
<player-stack src="/assets/blog/klucz-stripe-z-ograniczeniami/film-en.mp4" poster="/assets/blog/klucz-stripe-z-ograniczeniami/film-en.webp" title="A restricted Stripe key in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/klucz-stripe-z-ograniczeniami/film-en.webp" src="/assets/blog/klucz-stripe-z-ograniczeniami/film-en.mp4"></video></noscript>
<figcaption>The key wizard in Sellf settings, in test mode and with made-up data.</figcaption>
</figure>

## Should you give your store a Stripe restricted key or a secret key?

Give it the restricted key: think of it as a key to the till, not to the whole office. Stripe recommends such keys wherever you can use them, one per service, so your store gets its own.

| What it can do | Restricted key for Sellf | Key to the whole account |
|---|---|---|
| Take a payment | yes | yes |
| Issue a refund | yes | yes |
| Order a payout or a money transfer | no | yes |

A restricted key starts with `rk_` and a key to the whole account with `sk_`. Stripe now calls both a secret key ([API keys](https://docs.stripe.com/keys), [restricted keys](https://docs.stripe.com/keys/restricted-api-keys)).

## How do you create the key and paste it into Sellf?

Example: Olivia sells ebooks about balcony plants and connects her store to her Stripe account. Only the main administrator of the store sees this screen.

1. In Sellf she opens **Settings → Payments**, clicks **Configure Stripe**, then **Start Configuration**.
2. She picks **Test Mode** or **Live Mode** and clicks **Continue**. Test mode is enough to start.
3. In Stripe she clicks **Create secret key** and chooses her own permissions instead of full access. The wizard in Sellf still shows the button’s old name, Create restricted key.
4. She sets the rows from the list in the wizard. There are 13: 11 marked **Required** and 2 marked **Recommended**. They cover payments, refunds, subscriptions, VAT and payment notifications.
5. She clicks **Create key** and copies the key right away.
6. In Sellf she clicks **I've Created the Key**, pastes it and, under **Confirm Write access**, ticks the Write permissions she set.
7. She clicks **Validate API Key**, then **Save & Complete**.

<figure><img src="/assets/blog/klucz-stripe-z-ograniczeniami/en/krok-1-uprawnienia.webp" alt="Key wizard in Sellf: the list of permissions marked Required and Recommended" width="806" height="2633" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/klucz-stripe-z-ograniczeniami/en/krok-2-klucz.webp" alt="The key step: the key hidden behind dots and the Write permissions ticked" width="926" height="1255" loading="lazy" class="phone"></figure>

Sellf checks Read access itself and names whatever is missing. It cannot check Write access by itself, so it asks you to tick it. The key is encrypted before it goes into the store database. The full list of permissions is in the [Sellf documentation](https://docs.sellf.app/configuration/#stripe-restricted-key-permissions).

## What to keep in mind

- This key can still issue refunds, so treat it like a password.
- A key to the whole account works too and is quicker to set up. The restricted one takes a few extra minutes and leaves less to lose.
- If someone learned this key, they could not pay money out with it, and you delete it in Stripe and create a new one.

## How to replace the key, and why

Sellf suggests a new key every 90 days, the way you change a password. Create a new one in Stripe with the same permissions, go through the wizard again and only then delete the old one. On the same Stripe account the payment connection stays, so buyers keep getting access.

Key in place? Next, set up [BLIK and Przelewy24](/en/blog/blik-i-przelewy24-w-sklepie/), see [how to take a course refund](/en/blog/przyjmowanie-zwrotow/), and if you are still choosing a provider, read [Stripe vs Paddle](/en/blog/stripe-czy-paddle/). See also [what Sellf gives you free and in Pro](/en/#pricing).
