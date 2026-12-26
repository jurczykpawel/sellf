---
title: "How to add custom checkout fields in Sellf"
keyword: "custom checkout fields"
description: "Use custom checkout fields to ask for a child’s name before you print a poster. See what the buyer sees and where to find the answer in Payments."
topic: products
cover:
  product: "Personalized poster"
  price: "$12"
  field: "Name on poster"
  button: "Place order"
  result: "Sophie"
draft: true
---

Add custom checkout fields under **Checkout details** when you edit a product in Sellf. Buyers answer your questions before they pay. Open the order in **Payments** to read their answers.

<figure class="film">
<player-stack src="/assets/blog/pytanie-do-klienta-przy-zakupie/film-en.mp4" poster="/assets/blog/pytanie-do-klienta-przy-zakupie/film-en.webp" title="A custom checkout question in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/pytanie-do-klienta-przy-zakupie/film-en.webp" src="/assets/blog/pytanie-do-klienta-przy-zakupie/film-en.mp4"></video></noscript>
<figcaption>A question about the name on a poster, a purchase on a phone and the answer in the order. All details are made up.</figcaption>
</figure>

## How do I add custom checkout fields for a poster?

Take Natalie’s print shop as an example. She sells nursery posters for $12 each. This morning she has two orders from the same email address, worth $24 in total. A mother bought one print for each of her daughters. One should say Sophie and the other Hannah. Which name goes on the fox print?

Natalie could email the buyer and wait for a reply. Or she could ask for a name on each print’s order page. You can do this on the [free version of Sellf](/en/#pricing).

1. Open **Products** and edit the fox print.
2. Choose **Checkout details** and click **Add field**.
3. Keep the suggested **Field id**. Set **Field type** to **Text**. A single line is enough for a name.
4. Under **Label**, enter “What name goes on the poster?” Your buyer sees those exact words.
5. Check **required** and save the product. Repeat for the other design.

<figure><img src="/assets/blog/pytanie-do-klienta-przy-zakupie/en/pole.webp" alt="Poster name question with required checked" width="888" height="624" loading="lazy" class="phone"></figure>

## What does the buyer see on her phone?

Send her a link to the Sellf checkout page. A checkout embedded on another site won’t show these questions.

An asterisk marks the question about the name. If she leaves it blank, Sellf asks her to fill it in before she can pay. She types “Sophie” and pays $12. On the other print’s page she types “Hannah”.

<figure><img src="/assets/blog/pytanie-do-klienta-przy-zakupie/en/poster.webp" alt="Sophie entered at checkout for the fox poster" width="874" height="293" loading="lazy" class="phone"></figure>

## Where do I find the name after payment?

Go to **Payments** and click **Details** on the order for the fox print. Under **Checkout data**, you’ll see “Sophie” right below your question. You can prepare the print straight away.

<figure><img src="/assets/blog/pytanie-do-klienta-przy-zakupie/en/order.webp" alt="Sophie in the order details" width="826" height="163" loading="lazy" class="phone"></figure>

Leave the question alone until you’ve shipped both orders. Deleting it hides older answers from view. Changing the wording puts the old answers under the new question.

For a free product, collect answers through a webhook, a notification your shop sends to another tool. If you already use one, you can also [add buyers to your mailing list after a purchase](/en/blog/po-zakupie-klient-na-liscie-mailowej/).

## Which questions should I ask?

| Question | Field type | Required? |
| --- | --- | --- |
| What name goes on the poster? | Text | Yes |
| What would you like to practice in our session? | Multiline | No |
| What should I write about and who will read it? | Multiline | Yes |
| What should I write on the gift card? | Multiline | No |
| Where should I email the birthday voucher? | Email | Yes |

You can add up to ten questions per product. Start with one or two. Require an answer only if you need it to fill the order. You need an address to send a voucher. You can still wrap a gift if the buyer skips the message.

For a longer dedication, raise **Max length** from 200 to 500 characters. A counter below the box helps the buyer keep track.

These fields take text. Buyers can’t pick from a list or upload a file. If a larger print costs more, [set up price options](/en/blog/trzy-warianty-cenowe/).

For phone numbers, invoice details and attendees, turn on the corresponding options under **Custom checkout for this product**. A company that hasn’t picked its team yet can [add attendees after purchase](/en/blog/uczestnicy-dopisani-po-zakupie/).
