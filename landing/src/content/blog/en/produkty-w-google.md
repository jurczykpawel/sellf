---
title: "How to get your digital products on Google"
keyword: "get your digital products on Google"
description: "How to get your digital products on Google: Sellf prepares your product pages, you submit the list once in Search Console. Steps, an example and fixes."
topic: selling
cover:
  product: "A week of dinners"
  price: "$10"
  button: "Buy"
  result: "Listed by your shop"
draft: true
---

To get your digital products on Google, let your Sellf shop prepare the product pages and submit it once in Google Search Console. When they show up, and in what position, is Google’s decision.

<figure class="film">
<player-stack src="/assets/blog/produkty-w-google/film-en.mp4" poster="/assets/blog/produkty-w-google/film-en.webp" title="Sophie’s e-book on the shop’s list of pages"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/produkty-w-google/film-en.webp" src="/assets/blog/produkty-w-google/film-en.mp4"></video></noscript>
<figcaption>Sophie improves the name and description of her e-book and finds its address on the shop’s list of pages. Made-up data.</figcaption>
</figure>

## What does the shop do for you?

Take an example. Sophie sells a recipe e-book with a week of dinners for $10. She types its title into Google and does not see it. Her shop keeps a list of its pages at `/sitemap.xml`. A new product is on it within a minute if it is active, has **Listed on store page** turned on and is on sale.

The product page also tells Google the name, description, picture, the price the buyer sees (including a sale price) and the currency. When the buyer chooses the amount, no price is given. The product has separate addresses in English and in Polish. The payment page does not go to Google.

A hidden product can still be bought from its link, but we do not send it to Google.

## How do you get your digital products on Google in three steps?

1. Open the product in the panel. Improve **Product Name** in **Basics** and **Description** in **Offer**. In **Sales and settlement**, check that **Listed on store page** is on, then click **Update Product**.

<figure><img src="/assets/blog/produkty-w-google/en/nazwa-i-opis.webp" alt="The e-book’s description in the product editor" width="1000" height="1000" loading="lazy" class="phone"></figure>

The picture shows the **Description**. The name and description become the title and text of the page, so use in the name the words your buyer types. Google may show a different part of the page in its results.

<figure><img src="/assets/blog/produkty-w-google/en/widoczny.webp" alt="Listed on store page box ticked" width="1000" height="1000" loading="lazy" class="phone"></figure>

2. Open `your-shop.com/sitemap.xml` in a browser, then the address you see there. Your product page is on that list.

<figure><img src="/assets/blog/produkty-w-google/en/adres-na-liscie.webp" alt="The e-book’s address on the shop’s list of pages" width="1000" height="1000" loading="lazy" class="phone"></figure>

3. In [Google Search Console](https://support.google.com/webmasters/answer/9008080) add a **Domain** property and prove it is yours. Google gives you a short text that you paste into your domain settings as a TXT record, so you never touch the code of the site. Then in the **Sitemaps** report, type the full address, for example `https://your-shop.com/sitemap.xml`, into **Add a new sitemap** and click **Submit** ([Google help](https://support.google.com/webmasters/answer/7451001)). The record can be visible at once, or only after two or three days. This method needs your own domain, so if the shop still runs on a free address (such as `…vercel.app`), connect a domain first.

## Why is my product not on Google?

| What is happening | What to check |
|---|---|
| The product is hidden on the store page | Turn on **Listed on store page** |
| The product is inactive, or before its **Available From** date | Activate it, fix the date |
| You submitted the shop yesterday | Wait. According to [Google](https://developers.google.com/search/docs/fundamentals/seo-starter-guide), some changes show in a few hours, others take several months |
| A one-sentence description | Add what the buyer gets, who it is for and in what form |

Submitting a list gives no guarantee: Google decides what goes into its results.

And AI assistants? Assistant search bots that link to their sources can read your shop, while bots that collect text to train models are asked to stay away.

Sophie can also work on the sales page itself: see [how to build one without coding](/en/blog/strona-sprzedazowa-bez-kodowania/). Once people arrive, [tracking links show where they came from](/en/blog/skad-przychodza-kupujacy/). If this is your first product, the [built-in tips](/en/blog/pierwszy-produkt-z-podpowiedziami/) help. A shop on your own domain with no sales commission is described in [Sellf’s features](/en/#features).
