---
title: "Checkout that keeps customer details filled in"
keyword: "checkout that keeps customer details"
description: "A checkout that keeps customer details: change the quantity or add an extra and the total updates, while email and invoice details stay. Example and test."
topic: payments
cover:
  product: "Contract template"
  price: "$100"
  field: "megan@example.com"
  button: "Pay"
  result: "Details stay"
draft: true
---

No, the buyer does not have to type everything again. Sellf has a checkout that keeps customer details: when the quantity or an add-on changes, the total is recalculated, and the email and invoice details stay where they are.

<figure class="film">
<player-stack src="/assets/blog/kasa-nie-gubi-danych/film-en.mp4" poster="/assets/blog/kasa-nie-gubi-danych/film-en.webp" title="Megan changes the quantity and pays"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/kasa-nie-gubi-danych/film-en.webp" src="/assets/blog/kasa-nie-gubi-danych/film-en.mp4"></video></noscript>
<figcaption>Megan types her email and company details, changes one item to three, adds a checklist and pays. Made-up data.</figcaption>
</figure>

## How does a checkout that keeps customer details work?

Take an example. Peter sells a contract template for $30 per person, and a “Checklist” add-on for $10. Megan from the office types her email and company details, then remembers that three people need the template.

She changes the quantity from 1 to 3, and the total goes from $30 to $90. She adds the checklist and pays $100. Company details and email are where they were. The card number stays too. If each person should get their own access, also turn on **Participants** under **Checkout details**.

<figure><img src="/assets/blog/kasa-nie-gubi-danych/en/email-i-suma.webp" alt="Checkout with the add-on: $100 total and the typed email below" width="1000" height="600" loading="lazy" class="phone"></figure>

What about a discount code? It arrives with a link that carries the code, so the buyer types nothing. A 10% code that is not limited to one product is taken from the whole order, add-on included: $100 minus $10 is $90. More in [the post on the code field](/en/blog/pole-na-kod-rabatowy/).

Peter gets an order with the amount the buyer saw at checkout.

<figure><img src="/assets/blog/kasa-nie-gubi-danych/en/zamowienie.webp" alt="Megan’s $100 order on the payments list" width="1440" height="120" loading="lazy"></figure>

## When do details have to be typed again?

| Situation | What stays |
|---|---|
| Changing quantity, add-on or email | Details and card |
| A quantity outside the allowed range | Details stay and **Pay** waits. After fixing the number, the card number has to be typed again |
| Refreshing the page in the same tab | The email. Invoice details and card are empty, and the quantity is back to 1 |
| Coming back the next day in a new window | A buyer who is not signed in starts with an empty checkout |

So it is easier to finish in one go. When someone leaves without paying, see [what to do with an abandoned payment](/en/blog/porzucone-platnosci/).

## Where do you turn it on?

Set the quantity on the product: **Checkout details**, then **Custom checkout for this product** and **Quantity**. The **Maximum** field says how many can be ordered. This works for ordinary one-time products without a buyer-chosen amount.

Set up the add-on under **Order Bumps**: click **Create Bump**, choose the **Main Product (Trigger)** and **Bump Product (Offer)**, then **Save Order Bump**. Why offer an add-on is covered in [how to raise order value](/en/blog/jak-zwiekszyc-wartosc-zamowienia/). Company details from a tax number have [their own post](/en/blog/faktura-po-nipie/).

## A five-step test of your shop

1. Open checkout from a link with a code.
2. Type your email.
3. Change the quantity.
4. Add the add-on.
5. Check that the email and total are right.

Try it on a phone and on a computer, because buyers use both. Checkout and add-ons with no sales commission are described in [Sellf’s features](/en/#features).
