---
title: "How to win back customers after access expires"
keyword: "win back customers after access expires"
description: "Win back customers after access expires: a ready n8n template writes to them at once and sends a personal coupon two days later. See both emails."
topic: integrations
draft: true
cover:
  product: "30 days of back exercises"
  price: "$20"
  button: "Return with a code"
  result: "The coupon sends itself"
---

To win back customers after access expires, let a ready n8n template send a short message and, two days later, a personal coupon for the same product. The code works once, only for that email address, for 14 days.

<figure class="film">
<player-stack src="/assets/blog/kupon-po-koncu-dostepu/film-en.mp4" poster="/assets/blog/kupon-po-koncu-dostepu/film-en.webp" title="A coupon after access ends"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/kupon-po-koncu-dostepu/film-en.webp" src="/assets/blog/kupon-po-koncu-dostepu/film-en.mp4"></video></noscript>
<figcaption>Sample data. The mailbox is a drawing with the email text from this post.</figcaption>
</figure>

## How do you win back customers after access expires?

Megan sells 30 days of back exercises for $25. Robert’s month has just ended. This is an example. The store reports the end of access moments after the date, and the [template](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-access-expired-winback.json) does the rest:

1. It sends a message at once saying that access has ended.
2. It waits two days.
3. It creates a 20% coupon in your store and emails it.

You change the percentage and the number of days in the **Configuration (EDIT ME)** node.

<figure><img src="/assets/blog/kupon-po-koncu-dostepu/en/wygasl.webp" alt="The Access Expired screen with a Purchase Again button" width="936" height="1584" loading="lazy" class="phone"></figure>

Two days later the coupon shows in the panel under **Coupons**.

<figure><img src="/assets/blog/kupon-po-koncu-dostepu/en/kupon.webp" alt="A BACK coupon tied to the customer’s email" width="931" height="2753" loading="lazy" class="phone"></figure>

## What should the two emails say?

The template’s emails say “your progress is safe”. Keep that sentence only if it is true for you. Here are two short texts instead. In the **Send Expiry Notice** and **Send Win-back Email** nodes switch the **Subject** and **Text** fields to **Expression**, so the parts in brackets turn into the name, code and date. Type your own store address and name.

The first email:

```text
Subject: Your access to “{{ $json.productName }}” has ended

Hi,
your access to “{{ $json.productName }}” has just ended. Thank you for exercising with me. Any question? Just reply.

Megan
```

The second email:

```text
Subject: A code to return to “{{ $('Extract Expiry Data').item.json.productName }}”

Hi,
here is a code for {{ $('Configuration (EDIT ME)').item.json.discountPercent }}% off: {{ $json.data.code }}
It works once, only for this email address, until {{ $json.data.expires_at.slice(0, 10) }}.

https://yourshop.com/checkout/{{ $('Verify Signature').first().json.body.data.product.slug }}?coupon={{ $json.data.code }}

If the price has not changed, type this email address and click Apply.

Megan
```

<figure><img src="/assets/blog/kupon-po-koncu-dostepu/en/mail.webp" alt="The second email with the code and a link to the course" width="936" height="792" loading="lazy" class="phone"></figure>

The link matters: a normal checkout has no code field, so the code has to arrive with the link. The link goes straight to checkout (`/checkout/`), because the product page of an ended access does not carry the code on. A signed-in buyer who clicks **Purchase Again** gets the discount applied.

<figure><img src="/assets/blog/kupon-po-koncu-dostepu/en/kasa.webp" alt="Checkout at $20 after a 20% discount" width="1056" height="1373" loading="lazy" class="phone"></figure>

## What can this be worth?

As an example, 30 people finish their month in January. Three come back with the code and pay $20 each, $60 in all. How many return in your store, only your store can tell.

## What should you watch out for?

- Someone who buys again within those two days still gets the coupon. The template does not check.
- An ended subscription also reports the end of access, and the code does not work in a subscription checkout. In Sellf Pro set **Product scope** on the webhook and choose only your time-limited products.
- A refund removes access as revoked, so the template sends nothing.
- A discount email is marketing. Send it to people who agreed to offers, and a lawyer settles any doubt. The message from the store does not say who agreed. If you cannot check that, remove the connection after **Send Expiry Notice** in n8n and keep only the first email.

## What do you need?

- n8n (a subscription or [your own server](https://github.com/jurczykpawel/sellf/tree/main/n8n#shared-setup)) and a mailbox for sending. Ask someone who knows this to set it up.
- A free registration of your store and an API key ([pricing](/en/#pricing)). A normal key gives full access to the store, and Sellf Pro lets you narrow it.
- A webhook with the **Access Expired** event.

To sell the month itself, see [the 30 day challenge](/en/blog/dostep-na-czas/). You can also make a coupon for one person by hand, as in [the single-use discount code](/en/blog/jednorazowy-kod-rabatowy/). For a failed subscription payment read [this guide to failed payments](/en/blog/nieudana-platnosc-za-abonament/). See also [coupons in Sellf](/en/#feature-coupons).
