---
title: "Facebook Conversions API vs Pixel with consent"
keyword: "facebook conversions api vs pixel"
description: "Track purchases from Facebook and Instagram ads in Sellf. See how the Pixel and Conversions API work together and what Meta gets when a buyer says no."
topic: integrations
cover:
  product: "Ukulele course"
  price: "$24"
  button: "Buy now"
  result: "Sale from an ad?"
draft: true
---

Facebook Conversions API vs Pixel comes down to who reports the sale. The Pixel sends the purchase from your buyer’s browser, while Conversions API sends it from your store’s server. In Sellf, paste two values from Meta Events Manager and enable the cookie banner to ask permission before sending anything to Meta.

<figure class="film">
<player-stack src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/film-en.mp4" poster="/assets/blog/reklamy-i-zgoda-na-ciasteczka/film-en.webp" title="Facebook Conversions API vs Pixel with consent"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/reklamy-i-zgoda-na-ciasteczka/film-en.webp" src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/film-en.mp4"></video></noscript>
<figcaption>Tom sets up tracking and checks the banner on a phone using sample data.</figcaption>
</figure>

## Facebook Conversions API vs Pixel: what if the buyer closes the tab?

Suppose Tom sells a ukulele course for $24. Anna taps his Instagram ad, agrees to tracking and pays. Her bank confirms the payment. She puts her phone down because she knows the course link will land in her inbox.

The Pixel is a small piece of code that runs in Anna’s browser. If she never opens the thank you page, the Pixel might miss the sale. Sellf stores her consent with the order, so it can still report the purchase after she closes the tab.

What if Anna does come back? Both reports carry the same event name and ID. That lets Meta recognize a single $24 purchase.

## How do I track sales from Facebook and Instagram ads?

1. Open Meta Events Manager. In your dataset settings, find your Pixel ID and generate an access token for Conversions API. The token lets your store send events to Meta.
2. Open **Integrations** in Sellf and choose **Marketing**. Paste the number into **Pixel ID** and the token into **CAPI Token**. Check **Enable Conversions API (Server-Side)** and click **Save Config**.
3. Under **Consents**, choose the Sellf banner and check **Require Consent (Recommended)**. Select **Strict** and save.
4. Open your course link in a fresh private window. Accept cookies and [make a test purchase](/en/blog/test-zakupu-przed-startem/). Check Events Manager for a $24 purchase under the right Pixel ID.

<figure><img src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/en/meta.webp" alt="Pixel ID, masked token and enabled Conversions API checkbox" width="922" height="643" loading="lazy" class="phone"></figure>

The [free plan](/en/#pricing) includes Meta tracking with the Sellf banner. Using the banner from your own site requires Pro.

## What happens if a buyer declines?

Anna can still buy the course. Your **Conversion tracking mode** determines what your server sends to Meta.

| Mode | What does Meta receive after a refusal? |
| --- | --- |
| Strict | Nothing. |
| Limited | The purchase with a request to limit data use. |
| Permissive | The full purchase event. |

<figure><img src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/en/strict.webp" alt="Strict selected on the Consents tab" width="840" height="341" loading="lazy" class="phone"></figure>

The panel marks Limited as recommended. I’d start with Strict, the default. It gives you a simple answer when Anna asks about privacy. If she says no, her purchase stays out of Meta. Talk to a lawyer before choosing either of the other modes.

<figure><img src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/en/banner.webp" alt="Cookie banner on a phone with options to accept or reject cookies" width="936" height="653" loading="lazy" class="phone"></figure>

## Why does Meta show fewer purchases than my store?

Imagine ten people follow the ad and each buys a course. Two decline tracking. Tom sold ten courses at $24 each for a total of $240. In Strict mode, Meta can receive at most eight purchases worth $192. Check your store for actual sales. If you run several campaigns, [give each placement its own link](/en/blog/skad-przychodza-kupujacy/).

## What about Google Analytics?

Connect GA4 through Google Tag Manager under **Analytics**. Sending purchases from your server requires [your own server container](https://docs.sellf.app/cookie-consent/).

## Do other stores offer this too?

Yes. The Facebook and Instagram by Meta app on [Shopify](https://help.shopify.com/en/manual/promoting-marketing/analyze-marketing/meta-data-sharing) supports both reporting methods. You can also add a Pixel ID on [Stan Store](https://help.stan.store/article/153-how-do-i-add-pixel-ids-for-analytics) starting with Creator Pro at $99 a month and on [Beacons](https://beacons.ai/i/plans) starting with Creator Plus at $30 a month. Sellf has built-in settings for Meta and Google. There’s no dedicated TikTok field.
