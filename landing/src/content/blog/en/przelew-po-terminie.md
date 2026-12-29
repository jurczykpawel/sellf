---
title: "A late bank transfer after you cancelled the order"
keyword: "late bank transfer after order cancelled"
description: "Late bank transfer after order cancelled: accept it or send the money back? The steps in Sellf, a decision table and how long to hold a seat at weekends."
topic: payments
draft: true
cover:
  product: "Pottery class"
  price: "180 zł"
  button: "Accept"
  result: "The seat is hers again"
---

A late bank transfer after the order was cancelled can be accepted at the order price or sent back. If you still have a seat, accept it: the buyer gets access without ordering again. The shop never does this on its own.

<figure class="film">
<player-stack src="/assets/blog/przelew-po-terminie/film-en.mp4" poster="/assets/blog/przelew-po-terminie/film-en.webp" title="Accepting a late bank transfer in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/przelew-po-terminie/film-en.webp" src="/assets/blog/przelew-po-terminie/film-en.mp4"></video></noscript>
<figcaption>A cancelled order, the organiser accepting the payment and the buyer’s access, with made-up data.</figcaption>
</figure>

Bank transfers in Sellf go to a Polish bank account, so amounts here are in złoty (zł).

## What to do with a late bank transfer after the order was cancelled?

An example: Helen runs a pottery class for 8 people at 180 zł. Olivia ordered a seat by bank transfer, paid too late and the order is already cancelled. Her order page tells her not to pay it, and to contact the seller if the money is already on its way.

<figure><img src="/assets/blog/przelew-po-terminie/en/krok-1-anulowane.webp" alt="The cancelled order page telling the buyer not to send a transfer" width="917" height="722" loading="lazy" class="phone"></figure>

1. Open **Payments** and choose **Details** on the cancelled order.
2. Read the preview: the order price and today’s price, seats left in the session and the coupon state.
3. Fill in **Booked amount**, **Date received (UTC)** and **Reason for accepting**.
4. Click **Accept late transfer at order price** or **Do not accept**.

This is the preview Helen sees before deciding: the price has not changed and three seats are free.

<figure><img src="/assets/blog/przelew-po-terminie/en/krok-2-podglad.webp" alt="Preview before accepting: the order price of 180 zł and three free seats" width="907" height="274" loading="lazy" class="phone"></figure>

Once you accept, Olivia has her seat again. If she bought without an account, she gets a sign-in link by email. After **Do not accept** the order stays cancelled and the shop sends nothing: write to the buyer and return the money from your account. Changed your mind? Use **Accept after all**.

After signing in, Olivia sees the notes for participants:

<figure><img src="/assets/blog/przelew-po-terminie/en/krok-3-dostep.webp" alt="The notes for the class on the participant’s page" width="917" height="350" loading="lazy" class="phone"></figure>

## Accept it or return the money?

| Situation | What to do |
|---|---|
| There are free seats | Accept the payment at the order price |
| No seats, but you can add a stool | Tick **Accept over the limit: I know accepting goes over the seat limit.** and accept |
| No seats and no room to add one | **Do not accept** and send the money back |
| Too little arrived | The panel takes the full amount only: ask for the rest or return the money |
| Too much arrived | Enter the order amount, accept and send back the difference |

## Where the deadlines come from

A seat for an event waits 48 hours from the moment of ordering. After 24 hours a reminder goes out, and with [buyer emails](https://docs.sellf.app/buyer-emails/) turned on the buyer gets it by email. On the order page they can click **I have sent the transfer** once. If they do it before the deadline, the seat waits at least 72 more hours from that click. After that the order cancels itself and someone else can buy the seat.

On a clock: Olivia orders on Friday at 6 pm. The reminder goes out on Saturday at 6 pm, the cancellation on Sunday at 6 pm, and the money lands on Monday at 9 am, which is 63 hours later. For sign-ups before a weekend set 72 hours, so the seat waits until Monday at 6 pm. For a long weekend set 96.

You change the hours in **Settings**, on the **Payments** tab, in **Payment reminder after (hours)** and **Release the seat and price after (hours)**. New values apply to new orders. A longer hold has a price: when the class starts sooner than the hold lasts, buyers can only pay online.

These deadlines apply to events with **Event mode** on. An order for an ordinary product, such as a course file, does not expire by itself. You cancel it with **Cancel order**, and you accept a late transfer the same way.

## When Sellf issued the invoice

With automatic invoices the seat waits until the payment date on the invoice, 14 days by default. After a cancellation the panel reminds you to correct it. Decide about the payment first and make the correction only if you do not accept. Once the invoice is corrected, the order cannot be restored.

If the buyer has not sent the money yet and the deadline has not passed, they can [pay online instead of a bank transfer](/en/blog/przelew-zaplac-online/). To set up seats and price tiers, see [selling workshop seats](/en/blog/sprzedaz-miejsc-na-warsztaty/). See also [how Sellf handles events](/en/#feature-events).
