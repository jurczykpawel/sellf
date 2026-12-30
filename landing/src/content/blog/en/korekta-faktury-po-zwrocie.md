---
title: "Credit note after refund: what about the invoice"
keyword: "credit note after refund"
description: "Credit note after refund: issue it where the invoice was made, then record it in Sellf so you know it is done. An example, a table and a monthly list."
topic: payments
draft: true
cover:
  product: "Company training"
  price: "400 zł"
  button: "Mark"
  result: "Correction done"
---

A credit note after refund is made where the invoice was made: in Fakturownia or in your own invoicing program. In Sellf you only record that it is done. Sellf does not issue credit notes itself.

<figure class="film">
<player-stack src="/assets/blog/korekta-faktury-po-zwrocie/film-en.mp4" poster="/assets/blog/korekta-faktury-po-zwrocie/film-en.webp" title="From invoice and transfer to a recorded credit note"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/korekta-faktury-po-zwrocie/film-en.webp" src="/assets/blog/korekta-faktury-po-zwrocie/film-en.mp4"></video></noscript>
<figcaption>Tom marks the invoice, books the payment, records the refund and the credit note. The data is made up.</figcaption>
</figure>

## Credit note after refund: what happens to the invoice?

Example: Tom runs training courses in Poland. A company orders a seat for 400 zł by bank transfer, and Tom issues the invoice in his own program. The company pays and then cancels.

1. While the order awaits the transfer, Tom opens its **Details** in **Payments** and clicks **Invoice issued outside Sellf (hold without expiry)**. The order then waits for the transfer and is not cancelled automatically. The button is there only before the payment is marked.
2. When the money arrives, he clicks **Mark as paid**.
3. On cancellation he sends 400 zł back from his bank, clicks **Refund**, confirms the transfer and clicks **Record the refund**.
4. He issues the credit note in his invoicing program.
5. In the payment details he clicks **Mark as corrected** and sees **Correction recorded**.

You mark the invoice before the payment:

<figure><img src="/assets/blog/korekta-faktury-po-zwrocie/en/krok-1-faktura.webp" alt="The amount field and the “Invoice issued outside Sellf” button on a bank transfer order" width="898" height="936" loading="lazy" class="phone"></figure>

After a full refund, the same details show the correction button:

<figure><img src="/assets/blog/korekta-faktury-po-zwrocie/en/krok-2-korekta.webp" alt="The invoicing section after a full refund with the “Mark as corrected” button" width="816" height="466" loading="lazy" class="phone"></figure>

The click leaves a trace:

<figure><img src="/assets/blog/korekta-faktury-po-zwrocie/en/krok-3-odnotowana.webp" alt="The invoicing section showing “Correction recorded”" width="816" height="211" loading="lazy" class="phone"></figure>

An invoice from a connected Fakturownia account needs no marking. After the refund you create the correction in Fakturownia and click the same button. The click only records the fact and creates no document.

What about a card payment with an invoice you wrote by hand outside Sellf? The panel has no such mark for it. Add a note to the invoice in your own program, for example “refunded Dec 30, credit note issued”.

## What happened, and what about the invoice?

| What happened | The invoice | In Sellf |
|---|---|---|
| Full refund | issue a credit note | **Mark as corrected** |
| Partial refund | usually a credit note too, check with your accountant | no button |
| Cancelled transfer order with an invoice already sent | issue a credit note | **Mark as corrected** |
| No invoice | nothing to correct | nothing to click |

Rules differ by country. In Poland, for example, the government portal [biznes.gov.pl](https://www.biznes.gov.pl/pl/portal/00228) (checked December 30, 2026) says the seller issues a correcting invoice, among other cases, after returning all or part of a payment taken before the service. A correction to an invoice from KSeF, the national e-invoice system, is issued in KSeF. Ask your accountant about deadlines and tax returns.

For orders where Link is the seller (Stripe handles the tax), Link issues the document, not you.

## What do you do at the end of the month?

1. In **Payments**, set **Last 90 days** and go through the statuses **Refunded**, **Partially refunded** and the one starting with **Cancelled**.
2. Check which orders had an invoice. A Fakturownia invoice shows in the **Invoice** column, one you marked yourself shows in the order **Details**.
3. Issue the credit notes in Fakturownia or in your program.
4. Record them on the orders.

Three refunds, two invoices? Tom issues two credit notes and records them in the panel, and the third customer never asked for an invoice.

For sending the money back, see [refunding an online course](/en/blog/przyjmowanie-zwrotow/). The monthly file is covered in [the report for your accountant](/en/blog/zestawienie-dla-ksiegowej/), and company details in [filling them from a tax ID](/en/blog/faktura-po-nipie/). See also [what Sellf does](/en/#features).
