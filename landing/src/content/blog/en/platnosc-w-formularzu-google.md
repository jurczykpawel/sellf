---
title: "Google Forms payment options for a workshop"
keyword: "google forms payment"
description: "Compare Google Forms payment options for a $30 workshop. See what you keep after 12 bookings and how to handle the last seat when someone forgets to pay."
topic: integrations
cover:
  product: "Sourdough bread"
  price: "$30"
  button: "Book a seat"
  result: "No seats available"
draft: true
---

Google Forms payment collection takes an add-on. Google Forms itself collects responses, so you can also share bank transfer instructions or send people to a page that takes registration and payment together. For a small class among friends, a form and a bank transfer may be enough.

<figure class="film">
<player-stack src="/assets/blog/platnosc-w-formularzu-google/film-en.mp4" poster="/assets/blog/platnosc-w-formularzu-google/film-en.webp" title="Google Forms payment options for a workshop"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/platnosc-w-formularzu-google/film-en.webp" src="/assets/blog/platnosc-w-formularzu-google/film-en.mp4"></video></noscript>
<figcaption>Olive books the last seat and Beth checks her order in Sellf. All details are fictional.</figcaption>
</figure>

## Can Google Forms take payments?

No. [Google Forms](https://support.google.com/docs/answer/6281888) can ask who wants to come on Saturday and [save the replies in a spreadsheet](https://support.google.com/docs/answer/2917686). If you share your bank details, you still need to open your bank account to check who sent $30.

## Which Google Forms payment option fits your workshop?

Imagine Beth teaches a sourdough bread workshop. She has room for 12 bakers around the table. On Friday evening she needs to know how much flour to set aside.

1. **Form and bank transfer.** Give people a deadline and ask them to include the baker’s name in the transfer reference. That helps if someone buys Olive a class for her birthday.
2. **Form with an add-on.** Keep your questions and connect [Payable Forms](https://workspace.google.com/marketplace/app/payable_forms/353824655747) or [Neartail](https://workspace.google.com/marketplace/app/neartail_payment_for_google_forms/1009337415848). Payable works with PayPal, Square and Stripe.
3. **A booking page with payment.** In Sellf, Olive picks a date, answers Beth’s question and pays. Beth can read the answer in the paid order.

## What does it cost for 12 people?

Twelve $30 seats bring in $360. Assume one class a month, free transfers, $6 monthly hosting and US domestic cards. [Stripe](https://stripe.com/pricing) charges 2.9% plus $0.30 per card payment. That’s $1.17 each, or $14.04 for the class. Prices as of December 26, 2026, before taxes.

| Method | Fees including cards where applicable | You keep |
| --- | --- | ---: |
| Form and bank transfer | $0 | $360 |
| Payable Forms | $14.04 and $5.88 | $340.08 |
| Neartail billed annually | $14.04 and $18 | $327.96 |
| Sellf | $14.04 and $6 hosting | $339.96 |

Bank transfers cost the least. According to [Jotform](https://www.jotform.com/google-forms/payable-forms-pricing/), Payable charges $0.49 per $30 payment. It beats Sellf by just 12 cents here. At 13 bookings a month that fee reaches $6.37, more than the [store’s hosting cost](/en/#pricing) in this example.

## What happens at the seat limit?

Since January 2026 you can [close the form after 12 responses](https://workspaceupdates.googleblog.com/2026/01/forms-stop-collecting-responses.html). If only ten people paid, the form still closes. Beth has to check with the other two before offering their seats to anyone else.

Sellf holds a seat for 30 minutes while the buyer pays. When you [set up workshop bookings](/en/blog/sprzedaz-miejsc-na-warsztaty/), enable the scheduled task on your server that releases unpaid holds.

<figure><img src="/assets/blog/platnosc-w-formularzu-google/en/session.webp" alt="Sourdough bread workshop date with one seat left" width="864" height="1135" loading="lazy" class="phone"></figure>

## When is a form enough?

Use a form for free events, feedback or a few friends who pay at the door. If you spend Friday evenings chasing payments every month, a list of paid orders might be worth the fees.

## How do you collect registration and payment on one page?

1. Add Sourdough bread workshop as a product. Turn on **Event mode** and add a session with 12 seats at $30 each.
2. Open **Checkout details**, click **Add field** and select **Text**. Under **Label**, enter “Do you have a food allergy?” Only ask for health information if you need it to prepare the class.
3. Save and send Olive the Sellf checkout page link. The embedded checkout on another site won’t show this question.

<figure><img src="/assets/blog/platnosc-w-formularzu-google/en/question.webp" alt="Olive’s answer to the food allergy question at checkout" width="874" height="293" loading="lazy" class="phone"></figure>

Once Olive pays, the next visitor sees **No seats available**.

<figure><img src="/assets/blog/platnosc-w-formularzu-google/en/full.webp" alt="No seats available under the workshop date" width="763" height="533" loading="lazy" class="phone"></figure>

Open **Payments** and choose **Details** for Olive’s order. Look for her answer under **Checkout data**.

<figure><img src="/assets/blog/platnosc-w-formularzu-google/en/order.webp" alt="Olive’s answer in the order details" width="826" height="163" loading="lazy" class="phone"></figure>

## Can you keep the form and add a payment link?

Yes. Paste the checkout link into the confirmation message people see after submitting the form. You’ll have responses in Sheets and payments in the store. Ask for the same email address in both places.

For a company booking the whole table, see [group registration](/en/blog/szkola-jezykowa-zapis-grupy/) and [bank transfers and invoices](/en/blog/przelew-i-faktura-dla-firmy/). To reach new students, [compare your store with Eventbrite](/en/blog/alternatywa-dla-eventbrite/).
