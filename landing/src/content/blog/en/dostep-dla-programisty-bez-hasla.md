---
title: "API keys for your store, without your password"
keyword: "API keys for your store"
description: "API keys for your store let a developer work without your password. See how to create one with an end date, hand it over safely and revoke it later."
topic: integrations
draft: true
cover:
  product: "Sourdough bread course"
  price: "$39"
  button: "Buy the course"
  result: "Your password stays with you"
---

API keys for your store give a developer their own way in, so your panel password stays with you. In **API Keys** you create a key for that person, with a name and an end date. When the work is done, you revoke it and that key stops working.

<figure class="film">
<player-stack src="/assets/blog/dostep-dla-programisty-bez-hasla/film-en.mp4" poster="/assets/blog/dostep-dla-programisty-bez-hasla/film-en.webp" title="A key for your developer"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/dostep-dla-programisty-bez-hasla/film-en.webp" src="/assets/blog/dostep-dla-programisty-bez-hasla/film-en.mp4"></video></noscript>
<figcaption>Sample data. The developer’s page is drawn for this film, but it loads the courses from the store.</figcaption>
</figure>

## How do you make API keys for your store for a developer?

As an example: Megan sells bread baking courses. Jake is going to put a list of her courses on his page. Megan does not give him her password. She gives him a key, a long string of characters that lets Jake’s program ask the store.

1. Open **API Keys** and click **Create API Key**.
2. In **Key Name**, write who it is for and why, for example “Jake, course list”.
3. Under **Permissions**, untick **Full Access** and tick only **Products (Read)**. Jake will see the products but change nothing. He will also see the links to the materials a buyer gets after paying, so give the key to someone you trust.
4. Click **Show Advanced Options** and set the **Expiration Date**. After that day the key stops working by itself.

   <figure><img src="/assets/blog/dostep-dla-programisty-bez-hasla/en/klucz.webp" alt="A new Jake, course list key with the single Products (Read) permission" width="931" height="907" loading="lazy" class="phone"></figure>

   <figure><img src="/assets/blog/dostep-dla-programisty-bez-hasla/en/data.webp" alt="The expiration date of the key set under the advanced options" width="845" height="278" loading="lazy" class="phone"></figure>

5. Click **Create API Key** and copy the key right away. You only see it once.

You can create a key after [registering your store for free](/en/#pricing). Choosing permissions requires **Pro**. Free keys have full access, including refunds, so without Pro give a key only to someone you trust, and for a short time.

**Quick Presets** also has **Read Only**. It is a wider set: it shows customer data too, such as email addresses and payments.

## Which key for which job, and until when?

| What the person does | Which key | Until when |
|---|---|---|
| Puts a course list on a page | **Products (Read)** | the day the page is handed over |
| Builds a sales report | **Read Only** (customer data is visible too) | the end of work on the report |
| Adds products | **Products Only** (can also change, publish and delete them) | while the products are being added |
| Connects the store to a tool for good | a separate key for each tool | a year, then check it is still needed |

## What will the developer’s page show?

Jake’s program asks the store from his page’s server and shows the course names and prices. The key must not sit in the page code, because anyone who opens the page would see it.

<figure><img src="/assets/blog/dostep-dla-programisty-bez-hasla/en/strona.webp" alt="Jake’s page listing Megan’s courses with prices" width="936" height="763" loading="lazy" class="phone"></figure>

In the key table, **Last Used** shows when the key was last used.

## How do you switch the key off after the work?

Click the bin icon next to the key, then **Revoke Key** in the window. It works at once and you cannot undo it.

<figure><img class="phone" src="/assets/blog/dostep-dla-programisty-bez-hasla/en/uniewazniony.webp" alt="The Jake, course list key with the Revoked status" width="734" height="278" loading="lazy"></figure>

Need a new key in place of the old one? **Rotate Key** gives you a new one, and the old one keeps working for another day so the page does not break. If the key has leaked, choose revoke, not rotate.

What to watch out for:

- The key shows only once. Pass it on through a password manager, not in an ordinary message.
- After creating a key you can change only its name. Different permissions mean a new key.

## What do you write to the developer?

A ready message:

> Jake, please put the list of courses from my store on my page, with names and prices. I’m sending the key through a password manager, it works until January 13 and it can only read products. Keep it on the server, not in the page code. The guide is here: https://docs.sellf.app/api/

A store key is not the same thing as a [restricted Stripe key](/en/blog/klucz-stripe-z-ograniczeniami/), which is about payments. When the key goes to a program rather than a person, see the [AI agent for your store](/en/blog/agent-ai-w-sklepie/). If your store should announce purchases by itself, read [how to know that a purchase message is genuine](/en/blog/czy-webhook-o-zakupie-jest-prawdziwy/).
