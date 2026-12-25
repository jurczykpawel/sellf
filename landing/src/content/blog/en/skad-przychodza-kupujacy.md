---
title: "How to track sales from Instagram and email"
keyword: "how to track sales from instagram"
description: "How to track sales from Instagram: two ready links for your post and newsletter, then a report showing the orders and money each link brought."
topic: integrations
cover:
  product: "Printable planner"
  price: "$19"
  button: "Buy"
  result: "Where from?"
draft: true
---

How to track sales from Instagram: give every place its own link with a short tag at the end that says where the visitor came from. Sellf saves the tag with the order. The **Sales sources** report shows the orders and money each link brought.

<figure class="film">
<player-stack src="/assets/blog/skad-przychodza-kupujacy/film-en.mp4" poster="/assets/blog/skad-przychodza-kupujacy/film-en.webp" title="Where your buyers come from in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/skad-przychodza-kupujacy/film-en.webp" src="/assets/blog/skad-przychodza-kupujacy/film-en.mp4"></video></noscript>
<figcaption>A purchase from the Instagram link, then the report and the order details, on made-up data.</figcaption>
</figure>

## How to track sales from Instagram and your newsletter?

Emma sells a planner for $19. One link goes on Instagram, the other into her newsletter. Both lead straight to the product page. People search for these as UTM links:

```
https://yourshop.com/en/p/planner?utm_source=instagram&utm_medium=social&utm_campaign=launch
https://yourshop.com/en/p/planner?utm_source=newsletter&utm_medium=email&utm_campaign=launch
```

- **utm_source** says where the link is, for example instagram.
- **utm_medium** says what kind of place it is, for example social.
- **utm_campaign** is the name of your push, for example launch.

These are the same tags [Google uses](https://support.google.com/analytics/answer/10917952). Copy a link, swap in your shop and product, and pick the medium from this table. Use lowercase names, they are easier to repeat:

| Where the link goes | utm_medium |
|---|---|
| Instagram and Facebook without an ad | social |
| An ad on Instagram or Facebook | paid_social |
| Newsletter | email |
| An ad on Google | cpc |

## Where you see the result

In the dashboard open **Sales & reports**, then **Sales sources**. The report covers the last 30 days, and each row has among other things **Source**, **Campaign**, **Orders** and **Net revenue**. The **Channel** column shows technical names such as organic_social. Source and Campaign are enough to decide.

At the top of the report set the dates in **From** and **To** and click **Show**. **Attribution** defaults to **Last touch**, which means the last link that brought the buyer before the purchase. Before you publish, open each link once yourself: it should show that product page at once.

<figure><img src="/assets/blog/skad-przychodza-kupujacy/en/krok-1-zrodla.webp" alt="The Sales sources report with rows from the newsletter and from Instagram" width="800" height="800" loading="lazy" class="phone"></figure>

To check a single order, open **Payments**, click **Details** and find the **Where the buyer came from** box.

<figure><img src="/assets/blog/skad-przychodza-kupujacy/en/krok-2-skad.webp" alt="The Where the buyer came from box with source instagram and campaign launch" width="800" height="800" loading="lazy" class="phone"></figure>

## A decision from the report

This is an example, not a customer result. After a week Emma sees:

| Source | Orders | Net revenue |
|---|---|---|
| instagram | 12 | $228 |
| newsletter | 30 | $570 |

The newsletter brought two and a half times as many orders, so next week goes into the newsletter. If Instagram took her much more time, that is one more reason to write the email.

## What to remember

- **Always add the tag.** A link without one, opened inside an app, often counts as a direct visit.
- **Spell names the same way.** “launch” and “Launch” become two separate rows.
- **Link straight to the product.** Sellf remembers the first visit only for people who accepted cookies. For everyone else it saves the source from the link they used to buy.
- **Old orders keep** what was saved at the time of purchase.
- **Net** here means after refunds. The report does not subtract tax or Stripe fees.
- **A partner with a code** has a separate **Partner** column. See the [affiliate program](/en/blog/program-partnerski/).

Tags work with promotions too: send a [launch discount code](/en/blog/kody-rabatowe-na-premiere/) as one link, and [add the buyer to your email list](/en/blog/po-zakupie-klient-na-liscie-mailowej/) after the purchase. The details are in the [purchase source docs](https://docs.sellf.app/purchase-attribution/), and the plans are on the [Sellf pricing page](/en/#pricing).
