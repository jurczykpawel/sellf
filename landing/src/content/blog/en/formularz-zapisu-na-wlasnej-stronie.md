---
title: "Add checkout to your website without a new store"
keyword: "add checkout to website"
description: "Add checkout to your website without moving it to a store: turn on embedding in Sellf, paste a short snippet and sell or collect email signups."
topic: integrations
cover:
  product: "Plant care e-book"
  price: "$12"
  field: "your@email.com"
  button: "Buy"
  result: "Checkout on your blog"
draft: true
---

You can add checkout to your website without moving it to a new store. In Sellf you turn on embedding for a product, copy two lines of code and paste them on your page. A buyer pays by card right there, and for free material they leave an email address.

<figure class="film">
<player-stack src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/film-en.mp4" poster="/assets/blog/formularz-zapisu-na-wlasnej-stronie/film-en.webp" title="Sellf checkout on a blog"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/formularz-zapisu-na-wlasnej-stronie/film-en.webp" src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/film-en.mp4"></video></noscript>
<figcaption>From turning on embedding to checkout and signup on a sample blog, with made-up data.</figcaption>
</figure>

## How do you add checkout to your website?

Olivia writes a blog about plants. She has written an e-book and wants to sell it under an article people already read. She needs two things: a running Sellf store and a page where she can paste code. You host Sellf yourself, so you set up the store once and then embed its products.

1. Edit the product, find **Embed checkout** and turn on **Allow embedding this product's checkout on a third-party page**. Save.
2. Add your page address where your store is hosted, in the hosting settings. Enter only the start of it, such as `https://oliviasblog.com`, without the rest of the link, and restart the store. It is the `SELLF_EMBED_ALLOWED_ORIGINS` variable from the [installation guide](https://docs.sellf.app/deployment-vercel-netlify/).
3. In the product menu choose **Generate embed checkout snippet** and click **Copy Code**.

   <figure><img src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/en/krok-1-kod.webp" alt="The window with the snippet to paste on your own page" width="931" height="422" loading="lazy" class="phone"></figure>

4. Paste the snippet into the page where the checkout should be. It looks like this:

```html
<div data-sellf-embed data-product-slug="plants"></div>
<script src="https://shop.example.com/embed/v1/checkout.js"></script>
```

5. Open your page and make a test purchase.

If you prefer a small button to a full checkout, tick **Modal mode**. A click opens the checkout in a window over your page.

## What your reader sees on the page

**A paid product.** The checkout with the price and card fields appears where you pasted the snippet. After paying, the buyer lands on your store's page and gets a link by email to come back for the material.

<figure><img src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/en/krok-2-kasa.webp" alt="Sellf checkout embedded under a blog article" width="917" height="3322" loading="lazy" class="phone"></figure>

**Free material**, a product priced at $0. Instead of checkout there is an email field and a **Get access** button. After the click the reader sees “Check your email” and stays on your page. The link in the message opens the material. That is one way to collect addresses, for example [before a launch](/en/blog/maile-przed-premiera/).

<figure><img src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/en/krok-3-zapis.webp" alt="Free material on a blog: email field and a message to check your inbox" width="917" height="756" loading="lazy" class="phone"></figure>

## Language, discounts and more than one product

The buttons in the embedded checkout are in English on an English page. Site builders usually mark the page language for you.

For a promotion you can put a discount code in the snippet itself by adding `data-coupon="SPRING25"` next to the product name. The buyer sees it in a field above the checkout and can change it.

Every product has its own snippet. Olivia puts the paid e-book under a longer article and the free checklist on the page she links from social media. Both products are edited in one store, so she changes a price in one place and the pages stay as they are.

## Before you publish

Check that your site builder lets you paste your own code and runs it. If the page shows the code as plain text, look for an “HTML” block. Add a terms of service address in your Stripe dashboard, because embedded checkout does not work without it. Then buy your own product and check that the email with the link arrives.

Sellf takes no commission on sales. You pay Stripe for the payment and the cost of running the store. If you have a video and want signups inside the player, see [PlayerStack forms](https://docs.sellf.app/playerstack-leads/). Attaching a file is shown in [selling ebooks on your own website](/en/blog/sprzedaz-plikow-i-ebookow/).

See [what Sellf gives you free and in Pro](/en/#pricing).
