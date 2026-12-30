---
title: "What’s new in Sellf 2026.12.0 for your shop"
keyword: "what’s new in Sellf 2026.12.0"
description: "What’s new in Sellf 2026.12.0: the form asks what you sell, old products go to the archive, a refund removes only its own days and access emails arrive."
topic: news
draft: true
cover:
  product: "Pottery workshop"
  price: "$45"
  button: "Event"
  result: "Fields set"
---

Here is what’s new in Sellf 2026.12.0, released on December 12, 2026: you start a product by saying what you sell, and you can retire a course without taking it from buyers. Every newer Sellf has these changes, so update straight to the [latest version](/en/blog/co-nowego-2026-12-7/).

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-0/film-en.mp4" poster="/assets/blog/co-nowego-2026-12-0/film-en.webp" title="From “What are you selling?” to a workshop page"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-0/film-en.webp" src="/assets/blog/co-nowego-2026-12-0/film-en.mp4"></video></noscript>
<figcaption>Isla picks an event, adds a date and publishes the workshop page. The data is made up.</figcaption>
</figure>

## What’s new in Sellf 2026.12.0, and what do you get?

Six changes, each shown with one situation, as they work today. The full list is in the [release notes on GitHub](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.0).

### The form asks what you sell

Isla wants sign-ups for a pottery workshop. She clicks **Add Product** and answers **What are you selling?** with **Event**. The form shows fields for the date and the number of seats.

**You** do not hunt for settings across the whole form. **Your buyer** sees the date they are choosing. For a simple file, follow [your first product step by step](/en/blog/pierwszy-produkt-z-podpowiedziami/).

<figure><img src="/assets/blog/co-nowego-2026-12-0/en/krok-1-wybor.webp" alt="The question “What are you selling?” with six choices in the new product form" width="859" height="1267" loading="lazy" class="phone"></figure>

After you pick an event, the form holds dates and seats.

<figure><img src="/assets/blog/co-nowego-2026-12-0/en/krok-2-termin.webp" alt="Workshop date: start, end, time zone, title, venue and 12 seats" width="850" height="1382" loading="lazy" class="phone"></figure>

Once published, the buyer sees a page with the date.

<figure><img src="/assets/blog/co-nowego-2026-12-0/en/krok-3-strona.webp" alt="The pottery workshop page with a date to choose" width="931" height="1022" loading="lazy" class="phone"></figure>

### An old product goes to the archive

You delete last year’s course, which someone has already bought. Sellf asks to move it to the archive instead.

**You** keep only the current offer in the shop, and the orders stay. **Buyers** still open the course. See [how to retire a product](/en/blog/archiwum-zamiast-usuwania/).

### A refund removes only its own days

Olivia bought 30 days of access twice. You refund the second purchase, and the first 30 days stay.

**You** do not recalculate dates by hand. **She** keeps the days she paid for. See [how to take a refund request](/en/blog/przyjmowanie-zwrotow/).

### The access email after a closed tab

Jake buys without an account, pays and closes the tab right away. The first access email still reaches him.

**You** get fewer “I paid, where is my course?” messages. **The buyer** does not have to return to the confirmation page.

### An AI agent connected to your shop

You ask an AI agent to draft a new product or to sum up last week’s sales. It connects to the shop with a key that you create after a free registration.

**You** click less for repeated chores. **Buyers** see a product only once it is published. Before you hand over a key, read [what an agent can do in your shop](/en/blog/agent-ai-w-sklepie/).

### A credit note recorded in the panel

You refund a full training fee, and the invoice for it came from your own invoicing program. After you issue the credit note there, you click **Mark as corrected** in Sellf.

**You** know which corrections are done. **Your customer** gets the credit note from your invoicing program, as before.

## What do your buyers get?

- They change the quantity or add an extra at checkout, and the typed card stays.
- The first access email arrives, also after buying without an account.
- After a refund of one purchase, they keep access from the others.

## What changes in your daily work?

Before a bigger change you can switch on **Maintenance mode** in **Settings → System**. Visitors see your message instead of the checkout.

When a payment stops matching the product, for example the price changed while the buyer was paying, check **Payments**. Sellf records it there, and in some cases it waits for your decision.

Your customers’ data is better protected in this release.

## How do you update?

1. Update the shop to the latest version with the [update guide](https://docs.sellf.app/ui-upgrades/). A shop on 2026.10.6 or older goes to 2026.11.0 first.
2. Paste the new email templates and subjects into Supabase. See [email setup](https://docs.sellf.app/email-setup/).
3. If your AI agent used the older, separate MCP server, [connect it again](https://docs.sellf.app/connect-ai-agent/).

See [what Sellf does](/en/#features).
