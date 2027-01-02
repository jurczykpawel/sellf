---
title: "Switch Stripe account on a running online store"
keyword: "switch Stripe account"
description: "Switch Stripe account on your store after you register a company: new key, webhook, what customers keep and the old account. With a checklist."
topic: payments
cover:
  product: "New Stripe account"
  price: "3 steps"
  button: "Create Webhook"
  result: "Access stays"
draft: true
---

To switch Stripe account on your store, put the new key into the same wizard, the new publishable key on your server and create a webhook, so Stripe can tell the store “paid”. Products, customers and access stay. Keep the old account open while it has refunds or subscriptions.

<figure class="film">
<player-stack src="/assets/blog/zmiana-konta-stripe/film-en.mp4" poster="/assets/blog/zmiana-konta-stripe/film-en.webp" title="Switching the Stripe account in a Sellf store"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zmiana-konta-stripe/film-en.webp" src="/assets/blog/zmiana-konta-stripe/film-en.mp4"></video></noscript>
<figcaption>Mark connects the new account and makes a test purchase. In test mode, with made-up data.</figcaption>
</figure>

## How do you switch Stripe account on a running store?

An example: Mark sells photography courses and moved from a sole trader to a limited company. The company has a new Stripe account. Buyers still open their courses, because the store holds the access, not Stripe.

1. In the new account create a key. The post about the [restricted key](/en/blog/klucz-stripe-z-ograniczeniami/) shows which one.
2. In your store open **Settings → Payments** and click **Configure Another Mode**. A store with the key set only on the server may show **Configure Stripe** there.
3. Go through the wizard, paste the new account’s key and click **Save & Complete**.

The wizard ends with a request: **Set up the webhook on the new Stripe account**. With the same account it would show **Webhook kept**. If the webhook was set only on the server, the wizard will not ask for it, so do step 5 anyway.

<figure><img src="/assets/blog/zmiana-konta-stripe/en/krok-1-nowe-konto.webp" alt="The last wizard screen asking for a webhook on the new account" width="912" height="605" loading="lazy" class="phone"></figure>

4. On your store’s server, put the new account’s publishable key (it starts with `pk_`) in `STRIPE_PUBLISHABLE_KEY` and restart the store. A store on Vercel has this variable in the project settings, and after the change you make a new deployment. The wizard does not change this key, and without it checkout cannot take payments.
5. Open **Settings**, the **Payments** tab, and click **Create Webhook**. Without it the store may not learn about a payment or open access, so do the key and the webhook one after the other, ideally in a quiet hour.

<figure><img src="/assets/blog/zmiana-konta-stripe/en/krok-2-webhook.webp" alt="The webhook section in the payment settings" width="912" height="379" loading="lazy" class="phone"></figure>

6. Make a test purchase. If you get the confirmation and the course opens, it works.

<figure><img src="/assets/blog/zmiana-konta-stripe/en/krok-3-zakup.webp" alt="Confirmation of the test purchase of the course" width="1051" height="607" loading="lazy" class="phone"></figure>

The switch does not touch what a customer already has: products, orders or access in the store. New payments go to the new account, so from that moment the money goes to the company. Check the name buyers will see on their statement too: you set it in the new Stripe account. Tell your accountant the date the payments moved.

## What stays on the old account?

| Case | What to do |
|---|---|
| Refund for an order from before the switch | Make it in the old Stripe, then remove access under **Users** |
| Subscription started before the switch | The old account keeps charging and the store will not hear about it. First cancel it in the old Stripe, then under **Users** click **Stop payments and remove access**, and last ask the buyer to sign up again. While the store still shows access, it will not let them buy twice |
| Customers and cards | You can [copy them between accounts](https://docs.stripe.com/get-started/data-migrations/pan-copy-self-serve), but not payments or subscriptions |

The buyer also cannot cancel an old subscription from **My Purchases**, so write to those people in advance.

Want to go back to the old key? Run the same wizard again and create the webhook again.

## Checklist

1. List the subscriptions and orders that may need a refund.
2. Create the key on the new account.
3. Save the key in the store, change the publishable key on the server and click **Create Webhook** right away.
4. Make a [test purchase](/en/blog/test-zakupu-przed-startem/) of each kind: one-time and subscription.
5. Check the chosen payment methods in Stripe and in the store.
6. Keep the old account open for refunds.

See also [what Sellf gives you free and in Pro](/en/#pricing) and [how to take a refund](/en/blog/przyjmowanie-zwrotow/).
