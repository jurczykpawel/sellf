---
title: "How to sell workshop seats with price tiers"
keyword: "sell workshop seats"
description: "Sell workshop seats with a fixed pool and an early price: set the date, price tiers and a live seat count in Sellf and stop tracking sign-ups by hand."
topic: products
cover:
  product: "Floral design workshop"
  price: "$15"
  button: "Book a seat"
  result: "Next seats at $20"
draft: true
---

You sell workshop seats in Sellf as a product with a date, a seat pool and price tiers. The first people pay less, and when the cheaper seats are gone, Sellf starts selling at the higher price. You do not count sign-ups by hand or change prices late at night.

Ewa runs a floral design workshop for 45 people. Until now she collected sign-ups in messages and checked by hand who had paid. She wants to sell 30 seats at $15 and the next 15 at $20. If she sells them all, she collects 30 × $15 plus 15 × $20, which is $750. At a flat $15 it would be $675. This is an example, and your pool and prices can be very different.

## How to sell workshop seats step by step

An event is a one-time product. It cannot be a subscription, a bundle or a product where the buyer picks the price.

1. Create the product, set the price to 15 and open the **Dates and seats** section.
2. Turn on **Event mode** and click **Add session**.
3. Fill in **Start** and **End (event timezone)**, **Time zone**, **Title**, and **Venue** or **Online link (buyers only)**.
4. In **Total seats (empty: unlimited)** enter 45.
5. In the first price tier set **Price** to 15 and **Tier seats** to 30.
6. Click **Add tier**, set **Price** to 20 and leave the tier seats empty.
7. Save the product.

A tier can also have **Sales end**, for example a week before the workshop. The cheaper price then disappears on that day even if seats remain.

To add another date of the same workshop, click **Add session** in the same product. Each date has its own pool and tiers, and the buyer picks one at checkout.

After saving, click **What buyers will see / orders** next to the session. You see sold, reserved and available seats, plus the orders with their participants.

## What the buyer sees

At checkout the buyer picks a date and sees the price, the seat count, such as “30 seats left at this price”, and the note “Then $20”. They know what they pay now and what they would pay later. After the purchase they get access by email, and only people who bought that date see the online link.

When a buyer goes to payment, Sellf holds a seat for 30 minutes. Holds lower the number of seats on offer, so two people do not get the last one.

## What to watch out for

Set up a cron job on your server that releases expired holds every minute. The events documentation describes it, and without it abandoned payments may block seats for longer.

If one person should be able to buy several seats, turn on the **Quantity** and **Participants** modules in the **Checkout details** section. The buyer then enters the details of everyone who will attend.

You cannot delete a session that already has reservations. You can change its date and venue, or stop sales by unchecking **Sales open**. Exporting participants to CSV requires the free Registered licence.

Before you open sales, make a test purchase and read the access email. On your own server you need to update the magic link template so that it shows the date and the online link.

With rising tiers Sellf shows no comparison with the lowest price of the last 30 days, because it treats them as a price schedule. Check that this fits your offer and the rules that apply to you.

See [events among Sellf features](/en/#feature-events) and [Sellf licences](/en/#pricing).
