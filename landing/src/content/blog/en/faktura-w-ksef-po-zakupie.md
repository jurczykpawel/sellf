---
title: "KSeF e-invoice for online sales from your shop"
keyword: "KSeF e-invoice for online sales"
description: "KSeF e-invoice for online sales from a Polish company: Sellf does not send it itself. Compare Fakturownia with an n8n template and see what to set up."
topic: integrations
draft: true
cover:
  product: "Contract templates"
  price: "246 zł"
  button: "Buy"
  result: "Invoice data ready"
---

KSeF is Poland’s national invoice system and concerns sales by a Polish company. A KSeF e-invoice for online sales needs an extra tool, because Sellf does not send it itself: Fakturownia connected to your shop, or a ready n8n template you host.

<figure class="film">
<player-stack src="/assets/blog/faktura-w-ksef-po-zakupie/film-en.mp4" poster="/assets/blog/faktura-w-ksef-po-zakupie/film-en.webp" title="A company purchase and its invoice data"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/faktura-w-ksef-po-zakupie/film-en.webp" src="/assets/blog/faktura-w-ksef-po-zakupie/film-en.mp4"></video></noscript>
<figcaption>A company purchase and the invoice data from the template, with made-up numbers. The film sends nothing to KSeF.</figcaption>
</figure>

## When does an invoice go to KSeF?

You issue invoices for Polish companies in KSeF, also when your sales are small or VAT exempt: [from 1 January 2027 KSeF applies to everyone](https://ksef.podatki.gov.pl/etapy-wdrozenia-ksef/), [VAT payers and exempt businesses alike](https://ksef.podatki.gov.pl/jdg-i-msp/) (pages in Polish, checked 30 December 2026). The exception up to 10,000 zł a month applied until 31 December 2026. Invoices to private individuals are [voluntary](https://ksef.podatki.gov.pl/konsumenci-i-osoby-fizyczne/). Ask your accountant when in doubt.

## How does a KSeF e-invoice for online sales work?

As an example, Arthur sells contract templates to companies for 246 zł including VAT. Beth buys for her company: she ticks **I want a company invoice**, types the tax ID (NIP) and pays.

<figure><img src="/assets/blog/faktura-w-ksef-po-zakupie/en/kasa.webp" alt="Checkout with the company invoice box ticked and a tax ID" width="754" height="1694" loading="lazy" class="phone"></figure>

Arthur sees the company name, tax ID and address under **Payments**.

<figure><img src="/assets/blog/faktura-w-ksef-po-zakupie/en/panel.webp" alt="Order details with the buying company’s data" width="898" height="638" loading="lazy" class="phone"></figure>

From these details the n8n template builds the invoice by itself: 200 zł net, 46 zł VAT and 246 zł gross. This is a drawing with the content the template wrote.

<figure><img src="/assets/blog/faktura-w-ksef-po-zakupie/en/dane.webp" alt="Invoice data: seller, buyer, 200 zł net, 46 zł VAT, 246 zł gross" width="998" height="994" loading="lazy" class="phone"></figure>

## Fakturownia or your own template?

| | Fakturownia | Your own n8n template |
|---|---|---|
| What you need | A Fakturownia account and API token | n8n, [KSeF Gateway](https://github.com/jurczykpawel/ksef-gateway) and a free store registration |
| Who sets it up | You | A technical person |
| What it handles | Invoices for orders in your shop, including bank transfers and orders with add-ons | One product bought by a company, paid through Stripe, with one VAT rate |
| What you do by hand | Corrections after refunds | Bank transfers, orders with add-ons, corrections |

We recommend Fakturownia to start. Open **Settings**, **Store**, **Invoicing**, pick Fakturownia, enter your account domain and token, then click **Check connection**. You switch on KSeF authorisation and automatic sending in Fakturownia itself.

For the second way, hand a technical person the [template and its notes](https://github.com/jurczykpawel/sellf/tree/main/n8n#ksef-polish-e-invoicing). The template skips purchases without a valid tax ID. Have your company name, tax ID and address ready, because they go into the template.

## What should you set up before the first sale?

First enter the seller’s company name, tax ID and address in your shop. Then pick how invoices are issued. **Automatic** issues an invoice after payment, while with **Manual** you press a button in the order details. Automatic mode covers orders placed from the moment you switch it on, so older ones stay untouched.

A failed invoice does not stop the order, and the buyer gets what they paid for. After a failed attempt you see **Retry invoice** in the order details. Automatic retries need a background job that whoever runs your shop sets up. After a refund you issue the correction in Fakturownia and only record in your shop that it is done.

## What should you watch out for?

- The buyer has to tick **I want a company invoice** and give a tax ID.
- When you are not sure an invoice arrived, look in KSeF first. Send it again only if it is not there.
- Do your trial in the KSeF test environment.

Related posts: [invoices with a VAT exemption](/en/blog/faktura-ze-zwolnieniem-z-vat/), [invoice correction after a refund](/en/blog/korekta-faktury-po-zwrocie/) and [bank transfer with a company invoice](/en/blog/przelew-i-faktura-dla-firmy/). See also [what Sellf gives you for free](/en/#pricing).
