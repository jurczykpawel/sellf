---
title: "Members only page on your website, no new platform"
keyword: "members only page"
description: "Make a members only page on your own website: copy the code from Sellf, paste it on the page, and buyers sign in by email and read. No site move."
topic: integrations
cover:
  product: "Plant care course"
  price: "$19"
  field: "your@email.com"
  button: "Buy"
  result: "Lesson for buyers"
draft: true
---

A members only page can be the page you already have, with a short snippet from Sellf. You copy the code and paste it on your page. Buyers sign in by email and read, while everyone else lands on the product page.

<figure class="film">
<player-stack src="/assets/blog/blokada-tresci-na-stronie/film-en.mp4" poster="/assets/blog/blokada-tresci-na-stronie/film-en.webp" title="A members only page with Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/blokada-tresci-na-stronie/film-en.webp" src="/assets/blog/blokada-tresci-na-stronie/film-en.mp4"></video></noscript>
<figcaption>From the code in the panel to the lesson on a sample blog, with made-up data.</figcaption>
</figure>

## How do you make a members only page?

Olivia has a lesson about repotting plants on her blog. She wants only people who bought her $19 course to read it. The lesson stays at the same address, and Olivia does five things:

1. She adds a product priced at $19 in Sellf. She puts the lesson link in the product content, so a buyer knows where to find it.
2. She adds her blog address to the addresses her store allows. It is the same step as for a [checkout on your own page](/en/blog/formularz-zapisu-na-wlasnej-stronie/). When installing the store she also sets `LOGINWALL_SECRET`, as in the [installation guide](https://docs.sellf.app/deployment-vercel-netlify/).
3. In the product menu she chooses **Generate login wall snippet** and clicks **Copy Code**.

   <figure><img src="/assets/blog/blokada-tresci-na-stronie/en/krok-1-kod.webp" alt="The window with the login wall code to paste on a page" width="931" height="854" loading="lazy" class="phone"></figure>

4. She pastes the code into the `<head>` of the lesson page and saves.
5. She opens the lesson in a private window, to see what a new reader sees.

## Who sees what

A buyer opens the lesson address, types their email and clicks the link in the message. They come back to the lesson and read it.

<figure><img src="/assets/blog/blokada-tresci-na-stronie/en/krok-2-lekcja.webp" alt="The repotting lesson on a blog after signing in" width="936" height="797" loading="lazy" class="phone"></figure>

| Who opens the page | What they see |
|---|---|
| Guest | email sign-in; then the lesson if they bought it, otherwise the product page |
| Signed in without a purchase | the product page |
| Buyer | the lesson |
| Buyer after access has expired | the product page |

Someone who has not bought lands on the product page with the price and can buy the course. Olivia does not have to explain where to buy the course: the answer appears at the moment someone wants to read the lesson.

<figure><img src="/assets/blog/blokada-tresci-na-stronie/en/krok-3-produkt.webp" alt="The product page with a $19 price, where a visitor without a purchase ends up" width="785" height="914" loading="lazy" class="phone"></figure>

To give access for a set time, set it on the product. That is how [30 day access](/en/blog/dostep-na-czas/) works.

## Before you share the lesson address

Check three things. First, open the lesson in a private window: the store’s sign-in should appear instead of the text. Second, get into the product with a [100% code](/en/blog/darmowy-dostep-bez-karty/), which is a $0 test purchase, and sign in with the same email address. The lesson should open. Third, look at the page on a phone, because many readers will arrive from one.

A buyer has no password to remember. The address they bought with and one click on the link in the message are enough. Back in the same browser, they often see the lesson straight away. So Olivia does not send passwords or new links by hand, and the purchase in her store decides who gets in.

The blog stays as it was. Only who can read this one page changes. More lessons of the same course can use the same code.

## What to keep where

It is a good curtain for a lesson or an article. Keep downloads and recordings you care about inside the Sellf product itself: that is how you sell [ebooks](/en/blog/sprzedaz-plikow-i-ebookow/) and [video courses](/en/blog/sprzedaz-kursu-wideo/). You can also cover only part of a page: in the product menu choose **Generate gating snippet**.

See [how the login wall works](/en/#login-wall) and [what Sellf gives you free and in Pro](/en/#pricing).
