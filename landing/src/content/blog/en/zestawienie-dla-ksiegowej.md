---
title: "How to export sales for your accountant in Sellf"
keyword: "export sales for your accountant"
description: "Export sales for your accountant from Sellf, filter a month in a spreadsheet, check refunds against the original orders and find card fees in Stripe."
topic: products
cover:
  product: "Photo presets"
  price: "$15"
  button: "Export CSV"
  result: "December orders"
draft: true
---

To export sales for your accountant, open **Payments** in Sellf, choose a date range and click **Export CSV**. Keep the month you need in a spreadsheet and send your accountant a copy with product names, amounts, currencies and refunds. The export requires a free Registered license.

<figure class="film">
<player-stack src="/assets/blog/zestawienie-dla-ksiegowej/film-en.mp4" poster="/assets/blog/zestawienie-dla-ksiegowej/film-en.webp" title="How to export sales for your accountant in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zestawienie-dla-ksiegowej/film-en.webp" src="/assets/blog/zestawienie-dla-ksiegowej/film-en.mp4"></video></noscript>
<figcaption>Follow Tom from the payment filters to a refunded order in his downloaded file.</figcaption>
</figure>

## How do you export sales for your accountant?

It’s January 2 and your accountant wants December’s orders. The last 30 days would leave out the start of December. Here’s how to get the whole month in one download.

1. If you haven’t already, [register for a free key](/en/#pricing) and enter it under **License** in settings.
2. Open **Payments**, clear the search box and select **All Statuses**. Choosing **Completed** would leave out refunded orders.
3. Pick **Last 90 days** and click **Export CSV**. You can run five exports per hour.

<figure><img src="/assets/blog/zestawienie-dla-ksiegowej/en/filtry.webp" alt="Sellf payment filters with Last 90 days selected and the Export CSV button" width="1344" height="583" loading="lazy"></figure>

## How do you keep just one month?

In Google Sheets, choose **File → Import**. In Excel, use **Data → From Text/CSV**. Choose UTF-8 and a comma between columns. Check that the spreadsheet reads 15.00 as a number before adding up the amounts.

Filter **Created At** by the month you need. Timestamps use UTC. Check both ends of the month against your local time. If you’re in New York, an order placed at 9 pm on December 31 shows up as 2 am on January 1 in the file.

Leave out abandoned and unpaid orders. Flag disputes for your accountant. Copy the headers and visible rows into a fresh workbook. Sending the filtered original would give your accountant all three months of data.

## What do the columns mean?

| CSV heading | What to look for |
|---|---|
| Created At | When the order was created |
| Product Name | What the customer bought |
| Amount (major units) | Original amount in dollars for a USD sale |
| Currency | Currency code, such as USD |
| Net Total (major units) | Amount before tax |
| Tax Total (major units) | Tax on the order |
| Status | Payment outcome |
| Refunded Amount (major units) | How much you returned to the buyer |

When Stripe supplies the total and tax, Sellf subtracts the tax to get the net amount. Missing figures can leave either field blank. A blank tax field doesn’t tell you the tax rate was zero.

<figure><img src="/assets/blog/zestawienie-dla-ksiegowej/en/tabela.webp" alt="Selected columns from Tom’s CSV showing preset sales and one refund" width="1440" height="738" loading="lazy"></figure>

## How do you count refunds?

Take Tom, who [sells downloadable photo presets](/en/blog/sprzedaz-plikow-i-ebookow/). In this example he sells 24 packs at $15 in December. That’s $360. He refunds one December buyer in full that month, leaving $345 before fees.

Look for **refunded** or **partially_refunded** and deduct only the amount returned. A December [refund](/en/blog/przyjmowanie-zwrotow/) for a November order stays on the November row. Check the refund date separately before you send the December totals.

## Where do you find Stripe fees?

When you export Stripe transactions from the [Balance report](https://docs.stripe.com/reports/balance), the **fee** column shows processing costs. Sellf’s CSV leaves those out. It gives you product names and can also include orders paid by direct bank transfer outside Stripe.

## How do you compare Sellf orders with Stripe transactions?

Use the same reporting period for both files. Total each currency separately and keep the original exports so you can look up an order later.

## Does the export replace invoices?

No. The file lacks company billing details and business tax IDs. Ask your accountant which [invoices](/en/blog/faktura-po-nipie/) to include and whether they need customer email addresses in the spreadsheet.
