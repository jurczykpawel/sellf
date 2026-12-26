---
title: "Pay online instead of a bank transfer, at once"
keyword: "pay online instead of bank transfer"
description: "Pay online instead of bank transfer in Sellf: the buyer opens their order and clicks Pay online. The same amount, paid right away, nothing to check."
topic: products
cover:
  product: "Training"
  price: "400 zł"
  button: "Pay online"
  result: "Paid right away"
draft: true
---

Can a buyer pay online instead of bank transfer after choosing the transfer? Yes: they open their order page and click **Pay online**. It is the same order and amount, paid right away, and you check no bank statement.

<figure class="film">
<player-stack src="/assets/blog/przelew-zaplac-online/film-en.mp4" poster="/assets/blog/przelew-zaplac-online/film-en.webp" title="Paying online for a bank transfer order"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/przelew-zaplac-online/film-en.webp" src="/assets/blog/przelew-zaplac-online/film-en.mp4"></video></noscript>
<figcaption>A bank transfer order, a test card payment and the seller’s view, with made-up data.</figcaption>
</figure>

This is for a seller with a Polish company and a Polish bank account. Amounts are in Polish złoty (zł).

## Can a buyer pay online instead of bank transfer?

Example: Tom sells a training seat for 400 zł. On a Friday evening a buyer orders it by bank transfer, then decides to pay right away and be done with it.

1. After ordering they are on the page with the transfer details. Below them is the button **Pay online PLN 400.00**.
2. They click it and land on Stripe’s payment page. The amount is the one from the order.
3. They pay by card or another method shown there and return to their order. The status reads **Paid**.

<figure><img src="/assets/blog/przelew-zaplac-online/en/krok-1-zamowienie.webp" alt="Order page with transfer details and the Pay online button" width="859" height="1550" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/przelew-zaplac-online/en/krok-2-oplacone.webp" alt="The same order page with the status Paid" width="1018" height="240" loading="lazy" class="phone"></figure>

On Tom’s side the order turns paid on its own. He clicks nothing in the panel.

<figure><img src="/assets/blog/przelew-zaplac-online/en/krok-3-platnosci.webp" alt="The seller’s Payments page with the paid order" width="950" height="242" loading="lazy" class="phone"></figure>

The buyer lands on the order page right after ordering. They also get its link by email if you have [buyer emails](https://docs.sellf.app/buyer-emails/) turned on.

## What the buyer gains and what you gain

A buyer who orders on Friday evening with a bank transfer waits for the money to arrive, often until Monday. With an online payment the matter is closed in a few minutes. They copy no account number and no transfer title, so there is no digit to get wrong.

You do not have to match the money to the order. With a few orders a month that is a small thing, with dozens it is a job of its own every Monday. Sellf forces neither way. The buyer chooses whether to send a transfer or click the button.

## Bank transfer or online payment

| For the seller | Bank transfer | Online payment |
|---|---|---|
| When you see the money | when it arrives and you check | in Payments at once, then a Stripe payout |
| What you do by hand | check the statement and click **Mark as paid** | nothing |
| Fee on 400 zł | no Stripe fee | 7 zł (1.5% plus 1 zł) |
| Refund | send it from your bank and record it | in Sellf, as with a card |

The rate of 1.5% plus 1 zł applies to a standard card from the European Economic Area ([Stripe pricing](https://stripe.com/en-pl/pricing), checked 24 December 2026). Other cards and methods may cost differently. Sellf takes no commission.

## When a transfer is the right choice

Some buyers will not pay by card even with the button right below the details. A town office or a school often pays only by transfer against an invoice, and that is fine. The button is in nobody’s way and the transfer works as before. You switch nothing off and explain nothing to such a buyer. They get the same transfer details as always, and you click **Mark as paid** once the money is in.

## What to keep in mind

- The order link is private and works for 61 days. Ask the buyer not to share it.
- A cancelled order can no longer be paid online, and neither can an event order past its seat reservation deadline. The buyer places a new one.
- Someone who already sent a transfer should not pay again. Sellf does not see your bank account, so you send back any overpayment yourself.

To turn on bank transfers and invoice a company, see [bank transfer and invoice for a company](/en/blog/przelew-i-faktura-dla-firmy/). If you sell limited seats, see [selling workshop seats](/en/blog/sprzedaz-miejsc-na-warsztaty/). See also [what Sellf gives you free and in Pro](/en/#pricing).
