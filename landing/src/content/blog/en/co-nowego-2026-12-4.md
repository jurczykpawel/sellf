---
title: "What’s new in Sellf 2026.12.4 and 2026.12.5"
keyword: "what’s new in Sellf 2026.12.4"
description: "What’s new in Sellf 2026.12.4 and 2026.12.5: write buyer instructions in the panel, grant bundles by hand, use your own consent banner and sitemap."
topic: news
draft: true
cover:
  product: "Sourdough from scratch"
  price: "$19"
  button: "Pay"
  result: "Reads it at once"
---

Here is what’s new in Sellf 2026.12.4 and 2026.12.5, released on 21 and 22 December 2026: you write instructions for buyers in the panel, and a bundle granted by hand works like a bought one. Newer versions have these too, so update straight to the [latest one](/en/blog/co-nowego-2026-12-7/).

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-4/film-en.mp4" poster="/assets/blog/co-nowego-2026-12-4/film-en.webp" title="Instructions written in the panel and read by a buyer"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-4/film-en.webp" src="/assets/blog/co-nowego-2026-12-4/film-en.mp4"></video></noscript>
<figcaption>Grace writes instructions in the panel, and Lily reads them on the product page. The data is made up.</figcaption>
</figure>

## What’s new in Sellf 2026.12.4 and what do you get from it?

Six changes, each shown with one situation. The full lists are in the release notes on GitHub: [2026.12.4](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.4) and [2026.12.5](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.5).

### Instructions written right in your shop

Grace sells a sourdough course and wants to give buyers a short feeding guide. She writes it while editing the product, under **What the buyer gets**. She clicks **Add Content Item** and picks **Text (Markdown)** as the type. A preview shows below the field.

**You** do not prepare a separate file. **The buyer** reads the text on the product page without downloading anything. You can also add an **External link**, for example to an online meeting or a community group.

<figure><img src="/assets/blog/co-nowego-2026-12-4/en/tekst-w-panelu.webp" alt="A content item of type Text (Markdown) with a title, text and preview" width="936" height="749" loading="lazy" class="phone"></figure>

Once the product is saved, the guide is there for everyone with access to it.

<figure><img src="/assets/blog/co-nowego-2026-12-4/en/instrukcja-u-klienta.webp" alt="The buyer’s product page with the sourdough feeding guide" width="1056" height="610" loading="lazy" class="phone"></figure>

### A bundle granted by hand works like a bought one

A customer pays by bank transfer outside the shop, and you grant the bundle in the panel. They now get every product in it, for the same period as the bundle. **You** do not grant them one by one. The steps are in [granting a bundle by hand](/en/blog/nadanie-zestawu-recznie/).

A copy of a bundle also keeps its contents, post-purchase offer, categories and tags, so a new edition is quicker to set up.

### The cookie banner from your own site

Your site already has a consent banner, for example Cookiebot or OneTrust. In **Integrations → Consents** you choose **Banner from your site** (Pro), and the shop reads the same choice. **The buyer** is not asked twice about cookies. For consent and ads, see the [post about cookie consent](/en/blog/reklamy-i-zgoda-na-ciasteczka/).

### Consent at the moment of payment, and purchases in GA4

A buyer who rejects optional cookies and only then clicks **Pay** is left out of server-side marketing events. This covers the Sellf checkout. Embedded Stripe checkout on your own page keeps the choice from when the payment started.

If you measure sales through GTM Server-Side, enter the **GA4 Measurement ID** in integrations. **You** will then see the server purchase in GA4.

### You can see which account you are entering

A family member opens a buyer’s email on a computer signed in to another account. The page shows which account the link signs in to and asks before switching. **The buyer** does not land in someone else’s account, and sign-in is better protected. More in [sign-in emails in company mail](/en/blog/maile-logowania-w-firmowej-poczcie/).

### Your own sitemap for search engines

Every self-hosted shop now points search engines to its own sitemap. **You** do nothing, and search engines find your products more easily.

## What do the shop owner and the buyer get?

- **You**: fewer files and less granting by hand.
- **The buyer**: reads the guide at once, gets the whole bundle and sees no second banner.

## What changes in your daily work?

The Sellf banner stays the default, so you switch nothing. Server purchases reach GA4 only once you enter the **GA4 Measurement ID**.

## How do you update?

Update to the latest version with the [update guide](https://docs.sellf.app/ui-upgrades/). The [post on 2026.12.7](/en/blog/co-nowego-2026-12-7/) shows what later releases brought, and [what Sellf does](/en/#features) shows the whole offer.
