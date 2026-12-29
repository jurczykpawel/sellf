---
title: "Migrate from WooCommerce digital downloads"
keyword: "migrate from WooCommerce digital downloads"
description: "Migrate from WooCommerce digital downloads without losing buyers: an AI agent moves old orders and access to Sellf, and customers sign in by email."
topic: integrations
cover:
  product: "Watercolor Basics"
  price: "$39"
  button: "Open course"
  result: "Buyers come with you"
draft: true
---

How do you migrate from WooCommerce digital downloads without losing anyone? You move past orders, customers and their access to Sellf, and each customer signs in with the same email as before.

<figure class="film">
<player-stack src="/assets/blog/przeniesienie-sklepu-z-woocommerce/film-en.mp4" poster="/assets/blog/przeniesienie-sklepu-z-woocommerce/film-en.webp" title="Old orders in a new shop"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/przeniesienie-sklepu-z-woocommerce/film-en.webp" src="/assets/blog/przeniesienie-sklepu-z-woocommerce/film-en.mp4"></video></noscript>
<figcaption>Sample data. A script sent the orders through the same API an AI agent uses.</figcaption>
</figure>

## How do I migrate from WooCommerce digital downloads and keep my buyers?

Say Helen sells a course called Watercolor Basics for $39 on WooCommerce and has 240 orders. This is an example: 240 × $39 = $9,360. That total should still match after the move.

You don’t need to write code. You need two things:

- **A file from your old shop** with the orders: customer email, order number and date, amount, currency and the product bought. The [orders report built into WooCommerce](https://woocommerce.com/document/woocommerce-analytics/orders-report/) has no email addresses, so install the free [Advanced Order Export](https://wordpress.org/plugins/woo-order-export-lite/) plugin. Open **WooCommerce > Export Orders**, check under **Setup Fields** that email and currency are included, and download the CSV file.
- **An AI agent** connected to Sellf, such as Claude Code or Codex. The post about using an [AI agent for your store](/en/blog/agent-ai-w-sklepie/) shows how.

The dashboard has no upload button for the file: the agent does that job. It needs a key, which you can create after registering your shop for free: open **API Keys** and click **Create API Key**. Without Pro that key has full access, including refunds, so set an expiry date and keep approval prompts on.

1. **Create your products.** Ask the agent to add the course in Sellf. You add the lessons and files yourself, because the import carries over who bought what, not the materials.
2. **Give the agent the file** with this request:

> Move the orders from this WooCommerce file to Sellf. Create the customer accounts first, then run a practice pass of orders and access without saving and show me the errors. Start the real import only after I say yes.

3. **Check the practice run.** The agent checks every order and saves none of them. It shows what to fix, such as a product that doesn’t exist in Sellf.
4. **Say yes.** The agent sends orders in groups of up to 100, so Helen’s go in three.
5. **Compare the result with your file.** The report should show 240 orders worth $9,360.

## What moves to Sellf and what stays behind?

Orders keep their original dates, and customers and their access come along. March sales count in March. Open **Payments**, then **Orders**: the **Type** column shows “Import”, the name of the old shop and the old order number.

<figure><img src="/assets/blog/przeniesienie-sklepu-z-woocommerce/en/zamowienia.webp" alt="WooCommerce orders in Sellf with their old numbers and dates" width="1440" height="372" loading="lazy"></figure>

Your customer Grace opens the sign-in page, types her email and clicks **Send Magic Link**. She clicks the button in the email and finds her course under **My Products**. She doesn’t need her old password.

<figure><img src="/assets/blog/przeniesienie-sklepu-z-woocommerce/en/moje-produkty.webp" alt="The customer’s watercolor course on the My Products page" width="960" height="984" class="phone" loading="lazy"></figure>

What the import doesn’t do:

- It doesn’t move subscriptions.
- It sends no email to customers, so tell them yourself that they can sign in.
- It doesn’t issue invoices again.

## What if something goes wrong?

You can send the same file twice and nothing gets doubled. Something off? Undo the whole batch and start over. Do it before you write to your customers: once someone signs in to a new account or gets a refund, Sellf won’t undo the batch.

History import has been part of Sellf since version 2026.12.2 of December 19, 2026. The [import documentation](https://docs.sellf.app/import-history/) lists every rule. Still choosing a platform? Read [WooCommerce vs Shopify for digital files](/en/blog/woocommerce-czy-shopify-produkty-cyfrowe/) and see [what Sellf costs](/en/#pricing).
