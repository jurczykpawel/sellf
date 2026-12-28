---
title: Events and price tiers
description: Schedule sessions, limit seats and increase prices automatically.
---

An unlisted event can be purchased from its direct link and does not appear in the shop catalogue.

In the product editor, open the **Dates and seats** section and enable **Event mode**. Events support one-time products; bundles, subscriptions and custom pricing cannot use event mode. Repeat purchases are enabled automatically when event mode is first enabled.

Add a session with start/end dates, time zone, title, venue, optional additional days and total seats. Date inputs use UTC; the selected time zone controls buyer presentation. Leave capacity empty for unlimited seats. The online link must use HTTPS and is shown only in purchased-event access and access emails. Close sales to stop new purchases without removing the session.

Every session needs at least one price tier. For example, offer **30 seats at PLN 47** until a chosen date, followed by **PLN 67** with no tier limit. Tier seats and total session seats are separate limits. Sellf selects the cheapest available tier; reserved seats count against availability for 30 minutes. A bank transfer order holds its seats longer, see [Traditional bank transfers](/bank-transfers/). Schedule `/api/cron?job=seat-reservations-expire` every minute with the existing `CRON_SECRET` so expired reservations return their seats. Enter each tier's label, price, seat limit, optional sale end and unique order.

The number of unpaid orders holding seats is limited per session: 3 per e-mail address and network, 5 per network and 10 per e-mail address in total.

Save the product, reopen its settings and select **What buyers will see / orders**. The preview uses the same availability calculation as checkout and shows remaining seats at the current price, the next price and the sale deadline. The session overview shows sold, reserved and available seats, and pages of orders with participants. **Export participants CSV** exports confirmed participants and requires the same Sellf license as payment CSV exports.

A group order lists as many participants as seats were paid. An order paid without **Pay** on the shop's checkout keeps its seats and is flagged in the order details as paid without submitting the form.

## Free dates

A tier priced at 0 (or a 100% code) registers the buyer without any payment. A signed-in buyer gets the seat at once. A guest enters an e-mail address and receives a link; the seat is taken when they click it, so nobody can fill a date with other people's addresses. If the date fills up or stops being free before the click, the page says so and the buyer can choose another one. The registration is a completed order of 0 with the usual confirmation, quantity, participants, custom fields and terms. It has no refund and no invoice; **Cancel registration** in the order details releases the seat and the access.

## Refunds and disputes

A full refund releases the seat; participants of a group order lose what the order gave them, including bundle components you have since removed from the bundle. A partial refund changes nothing for the event.

While a dispute is open the seat stays taken and the order list marks it **In dispute**; the buyer does not see the join link of that order and the CSV leaves it out. If you win, everything is as before. If you lose, the seat returns to sale.

If a full refund does not go through and the money stays with you, the buyer's seat is confirmed again; when it has been sold meanwhile, the order is marked as oversold. The upgrade to 2026.12.6 releases the seats of already lost disputes on sessions that have not started.

You can update a purchased session's date or venue. Sessions and tiers referenced by reservations cannot be removed; close sales instead. API v1 product GET responses include `event_mode` and `sessions`, with nested `tiers`. POST/PATCH accepts the same fields. Omit `sessions` to retain it or send a complete replacement list, preserving existing session/tier IDs. Removing referenced entries returns HTTP 409. The MCP product tools support the same input.

The `purchase.completed` product and bump entries include `sessionId`, `sessionStartsAt`, `sessionLabel`, `tierId` and `tierLabel` for event lines only. Date and labels are order snapshots. Online links are excluded from this webhook.

For your external page, allow its origin in embed settings and read public availability:

```js
const response = await fetch(
  'https://shop.example.com/api/public/products/workshop/availability',
  { cache: 'no-store' }
);
if (!response.ok) throw new Error('Availability unavailable');
const { currency, sessions } = await response.json();
for (const session of sessions) {
  console.log(session.startsAt, session.currentTier?.price, currency,
    session.currentTier?.seatsLeft, session.nextTierPrice);
}
```

The public response contains neither online links nor participant data. Refresh it when starting checkout; availability can change while a visitor reads the page.

**Omnibus:** Sellf treats rising event tiers as a planned price schedule and does not present a 30-day lowest-price comparison for events. This is a seller decision to confirm for their offer and applicable requirements.

Self-hosters should update the magic-link template from `admin-panel/public/auth-email-templates/magic-link.html` to display event dates and online links in access emails. Existing custom templates need the optional `event_date` and `event_online_url` data fields.

## Unpaid seat limits

One network can hold at most as many unpaid seats of a session as the largest order you allow (the quantity module maximum), and at least five. This includes unpaid bank transfers. An e-mail address is limited by the number of unpaid orders above, not by seats, because anyone can type any address. If you allow 20 seats, a company can order 20 at once; a second unpaid order of 20 from the same network waits until the first is paid or expires.
