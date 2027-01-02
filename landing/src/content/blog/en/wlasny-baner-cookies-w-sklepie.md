---
title: "Use one cookie banner across website and shop"
keyword: "use one cookie banner across website and shop"
description: "Learn how to use one cookie banner across website and shop: your buyer answers once and the Pro shop reads that same choice. Steps, limits and the catch."
topic: integrations
draft: true
cover:
  product: "Exercise plan"
  price: "$25"
  button: "Buy"
  result: "Asked only once"
---

Yes, your shop can use the banner from your website, with Sellf Pro. To use one cookie banner across website and shop means your buyer answers once and the shop reads that answer. Without Pro the shop asks with its own.

<figure class="film">
<player-stack src="/assets/blog/wlasny-baner-cookies-w-sklepie/film-en.mp4" poster="/assets/blog/wlasny-baner-cookies-w-sklepie/film-en.webp" title="One cookie question on the website and in the shop"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/wlasny-baner-cookies-w-sklepie/film-en.webp" src="/assets/blog/wlasny-baner-cookies-w-sklepie/film-en.mp4"></video></noscript>
<figcaption>Emma connects the website banner to the shop. The website, buyer and prices are made up.</figcaption>
</figure>

## How can you use one cookie banner across website and shop?

Example: Emma is a physiotherapist. She has a website with a cookie banner and, next to it, a shop with an exercise plan for $25. Olivia accepts cookies on the website, clicks “See the plan” and sees a second question in the shop. Emma can spare her that.

<figure><img src="/assets/blog/wlasny-baner-cookies-w-sklepie/en/dwa-banery.webp" alt="The second cookie question in the shop" width="780" height="1400" loading="lazy" class="phone"></figure>

In the panel:

1. Open **Integrations**, then the **Consents** tab.
2. Under **Who asks your buyers for cookie consent** pick **Banner from your site**.
3. Choose **Your consent system** or leave **Detect automatically**.
4. In **Paste the banner code** paste the same code your website uses and click **Save Config**.

<figure><img src="/assets/blog/wlasny-baner-cookies-w-sklepie/en/kod-banera.webp" alt="Banner from your site selected and the banner code pasted" width="893" height="1306" loading="lazy" class="phone"></figure>

5. First answer the question in the banner on your website, in the same browser. Then click **Check live**. The panel shows which system it found and which choice it sees.

<figure><img src="/assets/blog/wlasny-baner-cookies-w-sklepie/en/sprawdz.webp" alt="Check live result with vanilla-cookieconsent detected" width="893" height="466" loading="lazy" class="phone"></figure>

If the panel shows a blocked address, click **Allow** and save again.

## What do you enter for your banner?

| Your banner | What you enter |
|---|---|
| Cookiebot | nothing, only the code |
| CookieYes | nothing, only the code |
| TrackStack | the configuration block from your website |
| vanilla-cookieconsent | the cookie name, if it is not `cc_cookie`; the start script has to [wait for the library](https://docs.sellf.app/cookie-consent/) |
| Own cookie | its name and the text that means consent |

Other systems are listed in the [consent documentation](https://docs.sellf.app/cookie-consent/). With Cookiebot use manual mode, because automatic blocking may stop the payment form.

## When is the buyer really asked only once?

The answer lives in a cookie, so the shop has to share the main domain with your website, for example `yoursite.com` and `shop.yoursite.com`. Watch out for a `www` address: set the main domain in your banner settings (in vanilla-cookieconsent: `cookie: { domain: 'yoursite.com' }`), or the shop will not see the answer.

Measured on 29.12.2026: after consent on `www.yoursite.com` with the main domain set, the shop did not ask again. Without it the shop asked again, just like a shop on a completely different domain. Cookiebot offers [consent sharing between domains](https://support.cookiebot.com/hc/en-us/articles/360003792573) (as of 29.12.2026). vanilla-cookieconsent has no such option.

<figure><img src="/assets/blog/wlasny-baner-cookies-w-sklepie/en/sklep-bez-banera.webp" alt="Shop with the exercise plan, with no cookie question" width="780" height="1400" loading="lazy" class="phone"></figure>

## How can you check it yourself?

After saving, open your website in a private window, answer the cookie question and go to the shop. If the question does not come back, all is well. If it does, check the cookie domain and whether the panel holds the same code your website runs.

## What else is worth knowing?

- No answer from the buyer means no consent.
- The banner works in the shop, on the product page and at checkout. The panel and the buyer’s account have none.
- If Pro lapses the banner keeps working, you just cannot change its settings. You can always return to the Sellf banner.

## When should you keep the Sellf banner?

Keep it when your website has no banner or you run no ads. The Sellf banner is in every version. If you measure purchases from ads, see [the post on Pixel and Conversions API](/en/blog/reklamy-i-zgoda-na-ciasteczka/) and [where your buyers come from](/en/blog/skad-przychodza-kupujacy/). The price of Pro is behind [View offer](/en/#pricing) in the pricing table.
