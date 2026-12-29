---
title: "Refund a bank transfer payment the right way"
keyword: "refund a bank transfer payment"
description: "Refund a bank transfer payment in Sellf: send the money back from your bank first, then record it. A full refund ends access, a partial one keeps it."
topic: payments
cover:
  product: "Spreadsheet course"
  price: "480 zł"
  button: "Record the refund"
  result: "partial refund"
draft: true
---

To refund a bank transfer payment, send the money back from your bank first and then record it in the shop, in **Payments**. The order matters, because a full refund recorded in the panel ends the buyer’s access right away.

<figure class="film">
<player-stack src="/assets/blog/zwrot-przy-przelewie/film-en.mp4" poster="/assets/blog/zwrot-przy-przelewie/film-en.webp" title="A partial refund of a bank transfer"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zwrot-przy-przelewie/film-en.webp" src="/assets/blog/zwrot-przy-przelewie/film-en.mp4"></video></noscript>
<figcaption>From the transfer to a partial refund, with made-up data.</figcaption>
</figure>

## How do you refund a bank transfer payment?

Example: Megan sells a spreadsheet course for 480 zł. Kate’s company paid for it by bank transfer. Megan had promised a 100 zł discount that the company did not get, so she sends 100 zł back.

1. Make the transfer from your bank. The shop does not collect buyers’ account numbers, so look up the sender’s account in your bank history. You can also just ask for it.
2. Open **Payments** and click **Refund** on the order.
3. In **Refund Reason** choose **Customer Request**.
4. Type 100. An empty field means the whole amount that is left.
5. Tick **I have sent PLN 100.00 back to the buyer by bank transfer** and click **Record the refund**.

In this window you pick the reason, type the amount and confirm the transfer:

<figure><img src="/assets/blog/zwrot-przy-przelewie/en/krok-1-zwrot.webp" alt="Refund window with 100 zł and the bank transfer confirmation ticked" width="926" height="1478" loading="lazy" class="phone"></figure>

The order now shows **Partially refunded** and 380 zł stays in it. Kate still watches the course.

This is the order in the payments list:

<figure><img src="/assets/blog/zwrot-przy-przelewie/en/krok-2-status.webp" alt="Payments with the partially refunded order" width="950" height="588" loading="lazy"></figure>

## What the buyer sees

In **My Purchases** the course is marked **Partially refunded**, or **Refunded** after a full refund. Tell the buyer about the refund yourself: Sellf sends no email about it, though [you can connect an automation](https://docs.sellf.app/buyer-emails/).

Kate sees the refunded amount next to the course:

<figure><img src="/assets/blog/zwrot-przy-przelewie/en/krok-3-kupujacy.webp" alt="The buyer’s purchases with the partially refunded course" width="1056" height="1214" loading="lazy" class="phone"></figure>

If refunds are turned on for the product, the buyer can click **Request Refund** in **My Purchases** too, after a transfer as well. You approve such a request with **Approve**, a confirmation that you sent the money, and **Approve and record the refund**. We explain the setup in the [refund policy guide](/en/blog/przyjmowanie-zwrotow/).

## Which case is yours?

| Situation | What you do | Access |
|---|---|---|
| The buyer cancels | send it all back and record a full refund | ends |
| They should have had a discount | send the difference and record a partial refund | stays |
| They paid twice | send the extra back from your bank and click nothing in the shop | stays |
| They have not paid yet | click **Cancel order**, there is no refund | ends, if you granted it before payment |

Sellf records only the amount of the order, so an overpayment is not stored in it. When you cancel an order you type a reason, and the buyer sees it.

## What stays and what is lost

A 480 zł course, 100 zł sent back, 380 zł stays in the order.

With a card from the European Economic Area there would be one more cost: the Stripe fee of 1.5% plus 1 zł on 480 zł, which is 8.20 zł, is not returned ([Stripe pricing](https://stripe.com/en-pl/pricing), checked on 29 December 2026). A plain bank transfer had no such Stripe fee.

## Keep in mind

- Order matters: the bank first, then the panel. If you record a full refund before the transfer, the buyer loses access before getting the money.
- A transfer order that was later paid online from its link is refunded with the **Refund** button and no transfer: the money goes back through Stripe the way the buyer paid.
- After a full refund, issue a correction in Fakturownia and click **Mark as corrected** in the payment details. After a partial one, ask your accountant what to do with the invoice.

See also [bank transfer and online payment](/en/blog/przelew-zaplac-online/) and [bank transfer with an invoice for a company](/en/blog/przelew-i-faktura-dla-firmy/). Check [what Sellf does](/en/#features).
