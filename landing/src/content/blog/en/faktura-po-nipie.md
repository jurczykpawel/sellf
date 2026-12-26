---
title: "Company lookup by VAT number at your checkout"
keyword: "company lookup by VAT number"
description: "Company lookup by VAT number for your Polish business buyers: they type the NIP, the company name and address appear. Here is how to turn it on."
topic: products
cover:
  product: "Team training"
  price: "$100"
  field: "NIP 1234563218"
  button: "Buy"
  result: "Details from the NIP"
draft: true
---

With company lookup by VAT number, your Polish business buyers do not retype their details. They enter the NIP, the Polish tax number, and Sellf fills in the company name and address. They can still edit them before paying.

<figure class="film">
<player-stack src="/assets/blog/faktura-po-nipie/film-en.mp4" poster="/assets/blog/faktura-po-nipie/film-en.webp" title="Company lookup at the Sellf checkout"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/faktura-po-nipie/film-en.webp" src="/assets/blog/faktura-po-nipie/film-en.mp4"></video></noscript>
<figcaption>An order with a company invoice and the details in the panel, with made-up data.</figcaption>
</figure>

## How does company lookup by VAT number work at checkout?

NIP is the Polish tax number every company has. GUS is Poland’s Central Statistical Office, which keeps the company register. Sellf asks that register for the company that owns the number.

An example: Tom sells a training course for $100. A company in Poland buys it and needs an invoice. The buyer ticks **I want a company invoice**, types the NIP and sees a card with the company name and address. If something is out of date, they click **Edit details**. A typo in the NIP shows as soon as they leave the field: the checkout asks them to check the digits. A person buying for themselves does not tick the box and sees nothing extra.

Tom sets it up once:

1. He gets a key to the GUS register. He writes to regon_bir@stat.gov.pl with his company details and the IP address of the server his store runs on. The service is free, and the [GUS page](https://api.stat.gov.pl/Home/RegonApi) lists what to send (the page is in Polish).
2. In the panel he opens **Settings → Integrations → GUS** and pastes the key in **GUS REGON API Key**.
3. He ticks **Enable automatic data fetching from GUS** and clicks **Save Configuration**.

   <figure><img src="/assets/blog/faktura-po-nipie/en/krok-1-klucz.webp" alt="GUS integration settings with the key field and automatic fetching turned on" width="797" height="720" loading="lazy" class="phone"></figure>

4. He opens the checkout and tries his own company’s NIP. The name and address should appear.

<figure><img src="/assets/blog/faktura-po-nipie/en/krok-2-karta.webp" alt="Checkout with the invoice box ticked, a NIP and a card with the company details" width="754" height="917" loading="lazy" class="phone"></figure>

## What a buyer from another country types

| Who buys | What they enter at checkout |
|---|---|
| Polish company | only the NIP, the name and address appear |
| Company from another EU country | the EU VAT number, then the name and address |
| Company outside the EU, or without a tax number | they click **I have no NIP or the company is outside the EU**, then enter country, name and address |

Sometimes the register does not answer. Then the buyer types the details and the purchase goes on. The same happens when the company is not in the register. All of this is about the checkout on your store’s own page.

Buying for a school or a branch? When the store collects an invoice recipient, the buyer ticks **Invoice for another institution (recipient)** and enters a second NIP. The recipient’s details appear the same way as the buyer’s.

For Tom that means fewer emails after the sale. The buyer sees at checkout what will go on the document and fixes it before paying, not after the invoice is out. With several seats for one company they do it once, in one order.

## The invoice after the purchase

Sellf does not issue the invoice itself. A connected Fakturownia account does it, or you do it from the data under **Payments**: open the order and you see the company name, tax ID and address. These are the details the buyer confirmed at checkout, so you do not have to email them for a tax number. Before you start selling, place one test order and check what you see in the panel.

<figure><img src="/assets/blog/faktura-po-nipie/en/krok-3-panel.webp" alt="Payment details with the buyer's company name, tax ID and address" width="898" height="686" loading="lazy" class="phone"></figure>

Does a town office buy for a school, or does someone pay by bank transfer? See [invoicing a town office paying by bank transfer](/en/blog/przelew-i-faktura-dla-firmy/). When one company signs up several people, see [group class registration](/en/blog/szkola-jezykowa-zapis-grupy/). Invoice settings are described in the [invoicing guide](https://docs.sellf.app/invoicing/).

See [what Sellf gives you free and in Pro](/en/#pricing).
