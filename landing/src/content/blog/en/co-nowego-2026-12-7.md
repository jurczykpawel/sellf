---
title: "What’s new in Sellf 2026.12.7 for your shop"
keyword: "what’s new in Sellf"
description: "What’s new in Sellf 2026.12.7: prices in the buyer’s currency, consent to delivery, limited sales that stop in time, clean totals and safer updates."
date: 2026-12-28
topic: products
cover:
  product: "Watercolor course"
  price: "€26.99"
  button: "Pay"
  result: "You see both amounts"
draft: true
---

Here is what’s new in Sellf 2026.12.7: buyers abroad pay in their own currency, you can ask for consent to immediate delivery, and the dashboard skips test payments. You explain less to customers and see your real sales.

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-7/film-en.mp4" poster="/assets/blog/co-nowego-2026-12-7/film-en.webp" title="A buyer pays in euros and the shop sees both amounts"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-7/film-en.webp" src="/assets/blog/co-nowego-2026-12-7/film-en.mp4"></video></noscript>
<figcaption>A buyer switches to euros, and the shop shows both amounts. The data and the rate are made up.</figcaption>
</figure>

## What’s new in Sellf for a shop owner?

Six changes, each shown with one situation. The full list is in the [release notes on GitHub](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.7).

### The price in the buyer’s currency

A buyer in Germany opens your course, which costs $29.99. She picks euros and, with our example rate and margin, sees €26.99. She pays exactly that.

**You** do not create a separate product in euros, and the order shows both amounts. **She** knows the total before she takes out her card. Turn it on in **Settings → Payments → Foreign sales**. It covers one-time purchases; subscriptions stay in the product currency. For separate prices in several currencies, see [selling in several currencies](/en/blog/sprzedaz-w-kilku-walutach/).

<figure><img src="/assets/blog/co-nowego-2026-12-7/en/cena-w-euro.webp" alt="Course page on a phone with a price of €26.99 after choosing euros" width="1056" height="1500" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/co-nowego-2026-12-7/en/obie-kwoty.webp" alt="Conversion section in the order details with the paid currency, rate and margin" width="1056" height="900" loading="lazy" class="phone"></figure>

### You can hand the sale to Stripe

You sell a course to many countries and do not want to work out tax in each one. With Managed Payments, Stripe sells under the Link brand: it issues the document and handles tax in the supported countries. It costs 3.5% of the amount, on top of the card fee.

**You** still deliver the content. **The buyer** gets the document from Link and access from your shop. It works for digital products, and buyers pay by card. See the [payment mode guide](https://docs.sellf.app/payment-mode/). The difference between selling yourself and having a seller of record is covered in [Stripe or Paddle](/en/blog/stripe-czy-paddle/).

### Consent to immediate delivery

A customer buys a file and downloads it at once. You can require a checkbox for immediate delivery at purchase, with your own text in Polish and English.

**You** keep on the order what the buyer accepted. **The buyer** gets a copy by email. Agree the wording with a lawyer.

### The last unit on sale

Olivia and Jake open checkout for the same last sale unit. Jake buys first. When Olivia clicks **Pay**, the payment stops and she sees the new total.

**You** do not have to explain a different amount on her statement later. **She** decides whether to pay.

### A dashboard without test payments

Before opening your shop you bought something with a test card. Now revenue, charts and goals count real sales only.

**You** see what you really earn. To see tests too, open **⋯** next to the product filter and select **Include test payments**. Nothing changes for buyers.

### Updates with a safety net

You click update and the new version will not start. The panel updater first starts it on trial and goes back to the old one if that fails. Before it changes the database, it saves a copy on your server.

**You** worry less with every release. **Buyers** are less likely to find your shop down.

## What do your buyers get?

- A price in their currency, and they pay what they see.
- The new price before they pay when a limited sale runs out.
- An email copy of the consent they ticked.
- Your answer to a new refund request in **My Purchases**.

## What changes in your daily work?

Foreign sales and Managed Payments start switched off. You turn them on when you want to.

Dashboard totals can drop if your shop had test payments. Your sales did not go down.

The buyer can read your reply to a new refund request, so write it to them.

## How do you update?

1. Update the shop with the [update guide](https://docs.sellf.app/ui-upgrades/). The database copy holds customer data, so limit access to the server.
2. Upload the new email templates in Supabase, so emails show your logo and the consent. See [email setup](https://docs.sellf.app/email-setup/).
3. In **Settings → Payments**, switch on what you want to use.

To see what Sellf does, look at [what Sellf does](/en/#features).
