---
title: "Export customers from your store: what you keep"
keyword: "export customers from your store"
description: "Export customers from your store in Sellf: purchases with email addresses download as a file. See what happens with products, access and subscriptions."
topic: access
cover:
  product: "Photography course"
  price: "$59"
  button: "Export CSV"
  result: "Customers in your file"
draft: true
---

Yes, you can export customers from your store in the panel: purchases with email addresses download as a file. The whole store database sits in your own account or on your own server. Downloading the file needs a free Registered license.

<figure class="film">
<player-stack src="/assets/blog/moje-dane-gdy-odejde/film-en.mp4" poster="/assets/blog/moje-dane-gdy-odejde/film-en.webp" title="Export customers and products from Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/moje-dane-gdy-odejde/film-en.webp" src="/assets/blog/moje-dane-gdy-odejde/film-en.mp4"></video></noscript>
<figcaption>Downloading payments and products in a sample shop, with made-up data.</figcaption>
</figure>

## How do you export customers from your store?

An example. Kate teaches photography and is choosing a shop for years. Before she lists her first $59 course, she wants to know how to leave. She downloads purchases in three steps:

1. If she has no Registered key yet, she [gets one for free](/en/#pricing) and pastes it in the license settings.
2. She opens **Payments** and keeps **All Statuses** and **All time**.
3. She clicks **Export CSV**. The file can be downloaded five times an hour.

<figure><img src="/assets/blog/moje-dane-gdy-odejde/en/krok-1-platnosci.webp" alt="Payments with the Export CSV button" width="1277" height="554" loading="lazy"></figure>

Each row in the file is one order: the buyer’s email, product, amount, currency, payment status, refund and date. Unfinished orders are there too, so pick your buyers by payment status.

Three of the columns in the downloaded file: email, product and date.

<figure><img src="/assets/blog/moje-dane-gdy-odejde/en/krok-2-plik.webp" alt="Three of the columns in the downloaded file: email, product and date" width="1440" height="536" loading="lazy"></figure>

The same file helps with bookkeeping, as in [exporting sales for your accountant](/en/blog/zestawienie-dla-ksiegowej/). It holds customer data, so keep it as carefully as your invoices.

## What do you take and from where?

| What | Where from |
|---|---|
| Purchases and emails | **Payments**, **Export CSV** |
| Products | **Products**, **Export**; full data through the API |
| Who can access what | through the API, with a developer or an [AI agent](/en/blog/agent-ai-w-sklepie/) |
| Files and recordings | wherever you keep them; Sellf holds links to them |
| Invoices | your invoicing tool, for example for [invoices with a tax ID](/en/blog/faktura-po-nipie/) |
| Subscriptions | they are in your Stripe account |

The **Products** file has the name, address, description, price and status. It has no currency and no materials. It covers only the visible page of the list, up to ten products, so in a bigger shop download every page.

<figure><img src="/assets/blog/moje-dane-gdy-odejde/en/krok-3-produkty.webp" alt="The confirmation to export the current list of 10 products" width="1056" height="470" loading="lazy" class="phone"></figure>

The panel has no separate button for downloading a list of users. You can read customers with their access, orders, products and coupons through the API. An API key also comes with the Registered license.

## What doesn’t fit in one file?

Card numbers stay with Stripe. Subscriptions are saved in your Stripe account too and [keep charging until someone cancels them](https://docs.stripe.com/billing/subscriptions/cancel), even after you change shops. The new tool has to recognise them and give access for them, which is a job to plan.

There are no passwords to move: buyers sign in with a link sent by email.

A copy of everything is the database: in Supabase or on your server. The free Supabase plan [has no daily backups](https://supabase.com/docs/guides/platform/backups), so make your own from time to time. The [Sellf docs](https://docs.sellf.app/deployment-coolify/#backup) show how on your own server.

## Three questions before you buy a tool

Ask them of any shop. Will I get a file with emails? Whose account does the money go to? What happens to subscriptions when I leave? In Sellf: yes, you download the file from the panel. The Stripe account is yours. Subscriptions stay on it, and moving access to a new tool is work for a developer.

The other direction works much the same way: see [moving a shop from WooCommerce](/en/blog/przeniesienie-sklepu-z-woocommerce/). Also see [what Sellf gives you free and in Pro](/en/#pricing).
