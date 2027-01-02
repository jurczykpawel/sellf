---
title: "n8n templates for online store: what runs itself?"
keyword: "n8n templates for online store"
description: "n8n templates for online store chores: sales in a spreadsheet, a report on your phone, invoices and mailing lists. See all 13 and pick the first."
topic: integrations
draft: true
cover:
  product: "Phone photography course"
  price: "$49"
  button: "Buy the course"
  result: "The spreadsheet fills itself"
---

After a sale quite a lot can happen by itself: a spreadsheet row, an invoice, a mailing list entry, a report on your phone and a comeback coupon. Sellf has 13 ready n8n templates for online store chores. Start with the one that takes the most of your time.

<figure class="film">
<player-stack src="/assets/blog/gotowe-automatyzacje-do-sklepu/film-en.mp4" poster="/assets/blog/gotowe-automatyzacje-do-sklepu/film-en.webp" title="Sales that log themselves"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/gotowe-automatyzacje-do-sklepu/film-en.webp" src="/assets/blog/gotowe-automatyzacje-do-sklepu/film-en.mp4"></video></noscript>
<figcaption>Sample data. The spreadsheet is a drawing with the text the template builds.</figcaption>
</figure>

## Which n8n templates for online store work should you start with?

n8n is a program that connects other programs. A template is a ready recipe: you load it and fill in your own details. Twelve templates do one concrete job, and the thirteenth is a [starting point for your own connections](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-webhooks-handler.json), meant for a technical person.

| What you do today | What the template does | What you need |
|---|---|---|
| You type sales into a spreadsheet | [Every sale in a Google Sheet](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-google-sheets.json) | a Google account |
| You open the store to see the numbers | [A daily report on Telegram](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-daily-sales-report.json) | Telegram and a bot |
| You check for refund requests | [A refund alert on Telegram](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-refund-alert.json) | Telegram and a bot |
| You check that store messages arrive | [An alert about a failed delivery](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-failed-webhooks-monitor.json) | Telegram and a bot |
| You invoice companies | [An invoice in Fakturownia (Polish service)](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-fakturownia.json) | a Fakturownia account |
| You invoice companies | [An invoice in iFirma (Polish service)](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-ifirma.json) | an iFirma account |
| You invoice companies | [An invoice in wFirma (Polish service)](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-wfirma.json) | a wFirma account |
| You file Polish e-invoices | [An invoice in KSeF, Poland’s system](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-ksef.json) | a separate KSeF gateway |
| You send a thank-you and an invoice | [An invoice and a thank-you email](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-invoice-delivery.json) | Fakturownia and a mailbox |
| You copy waitlist addresses | [Sign-ups on your mailing list](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-waitlist-collection.json) | Listmonk, a mailing program |
| You follow up after a free download | [Address on the list, email after 3 days](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-lead-nurture.json) | Listmonk and a mailbox |
| You write to people whose access ended | [A message and a comeback coupon](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-access-expired-winback.json) | a mailbox |

## Example: sales that log themselves

Oliver sells a phone photography course for $49 and types every sale into a spreadsheet. This is an example. Here is how he sets up the [spreadsheet template](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-google-sheets.json):

1. In Google Sheets he makes a tab called `Sales` and types the column names into the first row: `date`, `time`, `email`, `name`, `product`, `product_id`, `amount`, `currency`, `bump`, `coupon`, `guest`, `stripe_session`, `payment_intent`.
2. In n8n he loads the template with **Import from File**. In the **Configuration (EDIT ME)** node he pastes the address of the sheet, and in **Append Sale Row** he connects his Google account.
3. In the Sellf panel he opens **Webhooks**, clicks **Add Endpoint**, pastes the **Production URL** from the **Sellf Webhook** node and ticks **Purchase Completed**.

<figure><img src="/assets/blog/gotowe-automatyzacje-do-sklepu/en/endpoint.webp" alt="A new webhook with the n8n address and the Purchase Completed event ticked" width="931" height="2182" loading="lazy" class="phone"></figure>

4. After creating it he copies the **Signing Secret**, shown in full only once, and pastes it into **Configuration (EDIT ME)**. With it n8n accepts messages from the store only.
5. He switches the template on, clicks **Send Test** in Sellf, picks **Purchase Completed** under **Event Type** and sends it. A sample row appears in the sheet, and he can delete it.

From then on every purchase adds a row. The time in it is in UTC.

<figure><img src="/assets/blog/gotowe-automatyzacje-do-sklepu/en/arkusz.webp" alt="A spreadsheet with one row for a $49 course sale" width="936" height="542" loading="lazy" class="phone"></figure>

The second purchase goes under the first.

<figure><img src="/assets/blog/gotowe-automatyzacje-do-sklepu/en/arkusz-2.webp" alt="A spreadsheet with two course sale rows" width="936" height="946" loading="lazy" class="phone"></figure>

## What do you need for this?

- n8n: as a subscription or on your own server. On your own server you need to turn on [one setting](https://github.com/jurczykpawel/sellf/tree/main/n8n#shared-setup), and on the subscription, [according to the n8n documentation](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.code/), it is already on. The exception is KSeF: it needs [settings on your own server](https://github.com/jurczykpawel/sellf/tree/main/n8n#ksef-setup-and-operating-limits).
- A free registration of your store. Without it you cannot create the webhook or the API key the templates use ([pricing](/en/#pricing)).
- Someone who sets it up once. On your own server that person also switches on the setting.

## What should you watch out for?

- A template you have filled in holds the password of the connection to your store. Remove it before you send the file to anyone.
- A template does not update itself. You load the new version again.
- When a step fails, you open the failed run in n8n and click **Retry**. The [retry notes](https://github.com/jurczykpawel/sellf/tree/main/n8n#repeated-deliveries-and-retry) are on GitHub.

## What to read next?

This post helps you choose. [Buyers on your mailing list](/en/blog/po-zakupie-klient-na-liscie-mailowej/) shows a single connection, and [sales notifications on your phone](/en/blog/powiadomienia-o-sprzedazy-na-telefon/) shows the report alone. Why the connection has a password is explained in [checking a purchase webhook](/en/blog/czy-webhook-o-zakupie-jest-prawdziwy/). Would you rather ask for a report in words? See the [AI agent in your store](/en/blog/agent-ai-w-sklepie/). All connections are on the [Sellf webhooks](/en/#feature-webhooks) page.
