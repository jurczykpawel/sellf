---
title: "One time discount code for a single customer"
keyword: "one time discount code"
description: "Give one customer 25% off a course. Set a single use limit, send a checkout link and learn when to tie the discount to the buyer’s email address."
topic: products
cover:
  product: "Candle making course"
  price: "$24"
  button: "Buy with code"
  result: "One purchase"
draft: true
---

To make a one time discount code in Sellf, set **Global Usage Limit** to **1** and send your customer a link with the code. Once she buys, the next person pays full price. To keep someone else from using it first, tie the code to her email address too.

<figure class="film">
<player-stack src="/assets/blog/jednorazowy-kod-rabatowy/film-en.mp4" poster="/assets/blog/jednorazowy-kod-rabatowy/film-en.webp" title="Candle making course"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/jednorazowy-kod-rabatowy/film-en.webp" src="/assets/blog/jednorazowy-kod-rabatowy/film-en.mp4"></video></noscript>
<figcaption>Anna pays $24 and a friend tries the same link. All details are fictional.</figcaption>
</figure>

## How do I create a one time discount code?

Suppose Anna had trouble with her last order. Sophie offered her 25% off a candle making course that usually costs $32. That takes $8 off the price, so Anna should see $24 at checkout.

1. Open **Coupons** and click **Create Coupon**. Enter `FOR-ANNA` under **Coupon Code**. Use **Internal Name** for the previous order number so you can look it up if Anna writes back.
2. Choose a percentage discount and enter **25**. That’s the percentage off the original price, even if you quoted Anna a dollar amount.
3. Enter **1** under **Global Usage Limit**. Check the label carefully. There’s another limit right next to it.
4. Pick an end date under **Valid Until**. The code expires at the start of that date in UTC. If you promised the whole weekend, check what midnight UTC means in Anna’s time zone.
5. Under **Product Restriction**, tick the candle making course. Click **Save Coupon**.
6. Copy the course address and add `?coupon=FOR-ANNA` at the end. Paste the whole link into your reply.

<figure><img src="/assets/blog/jednorazowy-kod-rabatowy/en/coupon.webp" alt="FOR-ANNA with a 25% discount and a global limit of one use" width="931" height="2402" class="phone" loading="lazy"></figure>

Anna opens the link on her phone. She sees $24 before she even enters her email address. There’s no code to copy from the message.

<figure><img src="/assets/blog/jednorazowy-kod-rabatowy/en/discount.webp" alt="Candle making course at $24 with 25% off" width="1056" height="1570" class="phone" loading="lazy"></figure>

## What if Anna forwards the link to a friend?

After Anna buys, her friend sees the regular **$32** price. The box still says FOR-ANNA, with **Invalid coupon code** underneath. She can still buy the course at full price.

<figure><img src="/assets/blog/jednorazowy-kod-rabatowy/en/used.webp" alt="The $32 price and the invalid code message below the coupon field" width="1056" height="1426" class="phone" loading="lazy"></figure>

What if Anna forwards the link before she buys? Checking the price doesn’t use up the discount. Her friend could get there first. If Anna stops halfway through payment and the code seems to have stopped working, ask her to wait 15 minutes and open the link again.

## Per user or global limit?

| Setting | Can a friend get the discount after Anna buys? |
| --- | --- |
| Per User Limit of 1 alone | Yes. A different email address gets its own use. |
| Global Usage Limit of 1 | No. Anna used the only discount available. |

The first option works well for a [launch code](/en/blog/kody-rabatowe-na-premiere/) you send to your entire mailing list.

## How do I reserve the code for one email address?

Before saving, enter Anna’s email in lowercase under **Email Restriction** and click **Add**. Keep the global limit at one.

If Anna signs in with that address, Sellf applies the coupon automatically. You can send her the regular course link.

If she checks out as a guest, send the link with the code. Warn her that the code may look invalid at first. Once she enters the right email address, she needs to click **Apply** and check that the price drops to $24.

## What can I send Anna?

Hi Anna, I’m sorry about the trouble with your last order. You can get the candle making course for $24 instead of $32 here [paste link]. If the code looks invalid, enter the email address I’m writing to and click Apply. You can use this discount once.

## Do other stores offer this too?

Yes. [Gumroad](https://gumroad.com/help/article/128-discount-codes) counts total uses under **Limit quantity**. For 200 different codes, [Payhip](https://help.payhip.com/article/88-coupon-codes) is easier because it creates them in batches. In the [Sellf dashboard](/en/#features) you create one at a time.

For a company buying several seats, consider a [private offer](/en/blog/oferta-dla-jednej-firmy/). To give away the entire course, see [free access without a card](/en/blog/darmowy-dostep-bez-karty/).
