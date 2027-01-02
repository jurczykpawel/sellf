---
title: "Sales notifications on your phone, once a day"
keyword: "sales notifications on your phone"
description: "Get sales notifications on your phone once a day: a ready n8n template sends your orders and revenue to Telegram. See the message and the setup steps."
topic: integrations
draft: true
cover:
  product: "Running plan"
  price: "$19"
  button: "Buy the plan"
  result: "Evening report on your phone"
---

You can get sales notifications on your phone once a day, at the hour you choose: one Telegram message with that day’s sales. A ready template checks your store every day and writes to you. If you prefer, you can get a message for every single sale.

<figure class="film">
<player-stack src="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/film-en.mp4" poster="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/film-en.webp" title="Sales on your phone"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/film-en.webp" src="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/film-en.mp4"></video></noscript>
<figcaption>Sample data. The phone screen is a drawing with the text the template writes.</figcaption>
</figure>

## What do sales notifications on your phone look like?

Sophie sells a running plan for $19 and a warm-up guide for $9. As an example, one day she sells three plans and one guide, $66 in total. In the evening her phone shows:

> 📊 **Sellf Daily Report**<br>
> 📅 2026-12-29
>
> 💰 Revenue today: **$66.00**<br>
> 🛒 Orders today: **4**<br>
> 👥 Users with access: **4**<br>
> 📦 Active products: **2**<br>
> ↩️ Pending refunds: **0**
>
> 🏆 **Top products (today):**<br>
> 1\. Running plan - $57.00<br>
> 2\. Warm-up guide - $9.00

**Users with access** counts everyone who can open your products, including buyers from earlier days. **Pending refunds** are refund requests waiting for your decision.

## What do I need?

- n8n, a program that runs automations. You can host it yourself or pay for a subscription.
- A Telegram account and your own bot, created with @BotFather.
- A key from your store. You can create one after [registering your store for free](/en/#pricing).

## How do I set it up?

1. Download the [daily report template](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-daily-sales-report.json) and add it in n8n with **Import from File**.
2. In Sellf, open **API Keys**, click **Create API Key**, name it and copy it right away. You only see it once.

   <figure><img src="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/en/klucz.webp" alt="A new Phone report key with Read Only selected" width="931" height="480" loading="lazy" class="phone"></figure>

3. In n8n, paste the key into one field: in the **Get Dashboard Stats** and **Get Top Products** boxes, add a **Header Auth** credential with the name `Authorization` and the value `Bearer`, a space, your key.
4. In **Configuration (EDIT ME)**, enter your store address and chat number. The [n8n guide](https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.telegram/common-issues/) shows how to find it.
5. In **Send to Telegram**, connect your bot.
6. The template runs at 9 a.m. and counts sales since the start of the day, so a morning report is nearly empty. In **Every Day at 9:00** pick the evening, for example 9 p.m., check the time zone and switch the automation on.

   <figure><img src="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/en/telefon.webp" alt="A phone with the report: $66.00 in revenue, four orders and two products" width="907" height="838" loading="lazy" class="phone"></figure>

Sales made after the report show up in your dashboard. The day follows UTC time, so for almost a whole day in the report, pick a time shortly before midnight UTC. In the Americas that comes earlier: in New York, before 7 p.m.

The rest is in the [template notes on GitHub](https://github.com/jurczykpawel/sellf/tree/main/n8n#shared-setup). Read more about keys in the [Sellf docs](https://docs.sellf.app/api/).

A free key has full access to your store, so paste it only into tools you trust. With Sellf Pro you can choose **Read Only**, which is all this report needs.

## When is the dashboard enough?

If you sell a few things a month and open your store anyway, the dashboard is enough. Skip the automation.

It pays off when more than one person follows the sales. One shared chat and one evening report end the question “how did we do today?”. The other case is a launch: instead of refreshing the page, you wait for the message.

Want to hear about every sale right away? Your store announces each one on its own, and n8n passes it to Telegram. Set up the connection as in [adding buyers to your email list](/en/blog/po-zakupie-klient-na-liscie-mailowej/), and put a Telegram box at the end where the newsletter tool was.

If you would rather ask about sales in your own words, see the [AI agent for your store](/en/blog/agent-ai-w-sklepie/).
