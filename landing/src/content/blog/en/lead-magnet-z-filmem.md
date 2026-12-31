---
title: "Email capture inside a video player on your site"
keyword: "email capture inside video player"
description: "Email capture inside a video player: viewers leave their address while the lesson plays and get the material after clicking the link sent by email."
topic: integrations
draft: true
cover:
  product: "Paint and brush list"
  price: "$0"
  field: "you@example.com"
  button: "Send access link"
  result: "Signups from your video"
---

Email capture inside a video player works on your own site with PlayerStack, our free player, connected to a free product in Sellf. The viewer types an email inside the video frame, clicks the link in the message and only then gets the material.

<figure class="film">
<player-stack src="/assets/blog/lead-magnet-z-filmem/film-en.mp4" poster="/assets/blog/lead-magnet-z-filmem/film-en.webp" title="Signups while the video plays"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/lead-magnet-z-filmem/film-en.webp" src="/assets/blog/lead-magnet-z-filmem/film-en.mp4"></video></noscript>
<figcaption>A sample lesson, the signup and the email with the link. All data is made up.</figcaption>
</figure>

## How do you collect signups while a video plays on your own site?

Here is an example: Hannah teaches watercolour and has a sample lesson on her site. Halfway through, the video stops and an email field appears in the player. Ivy types her address, reads “Check your email” and the video plays on.

<figure><img src="/assets/blog/lead-magnet-z-filmem/en/formularz.webp" alt="Signup form inside the player on a watercolour lesson page" width="1037" height="974" loading="lazy" class="phone"></figure>

Ivy clicks the link in the email, then **Sign in**, and gets the paint and brush list. The signup is confirmed only after that click, so typing someone else’s address does nothing. An unconfirmed request expires after a day.

<figure><img src="/assets/blog/lead-magnet-z-filmem/en/lista.webp" alt="The paint and brush list opened from the email link" width="1056" height="785" loading="lazy" class="phone"></figure>

Hannah then sees her under **Users**, where **Manage Access** shows what she received.

<figure><img src="/assets/blog/lead-magnet-z-filmem/en/panel.webp" alt="A new person’s access to the paint list in the store panel" width="979" height="1013" loading="lazy" class="phone"></figure>

## How do you set up email capture inside a video player?

1. Add a product with the **Free material** scenario and put your list in it.
2. In **Sales and settlement**, switch on **Allow embedding this product's checkout on a third-party page**.
3. In **Checkout details** you will find **PlayerStack lead form**. Fill in **Consent wording (English)** and **Consent version**. When you change the wording, change the version too.

   <figure><img src="/assets/blog/lead-magnet-z-filmem/en/ustawienia.webp" alt="PlayerStack lead form with the consent wording and version" width="934" height="698" loading="lazy" class="phone"></figure>

4. Add your site address to the store’s allowed addresses and ask whoever runs your site to add the player. The details are in the [PlayerStack lead form guide](https://docs.sellf.app/playerstack-leads/).

The newsletter box starts unchecked and is optional, so people who leave it empty get the material too. **List signup required** changes that, and as the panel warns, it may affect whether consent is freely given, so it is your decision and worth checking with a lawyer.

Sellf does not send newsletters itself. A person reaches your email tool through the `lead.captured` webhook, an automatic notification that needs a free store registration. Add only people who ticked the consent. The post on [adding buyers to your email list](/en/blog/po-zakupie-klient-na-liscie-mailowej/) shows how to connect it.

## When should the form appear?

| When | What you gain | What you risk |
|---|---|---|
| Before the video | Every viewer sees the email field | Some leave before they see anything |
| Halfway | The viewer already knows they like the lesson | Without an address they cannot watch the rest |
| After the video | You ask people who watched it all, and they can skip | Anyone who leaves early never sees the form |

By default the form appears after the video. Whoever runs your site can choose another moment in the player code.

## What should you check before publishing?

Before you share the lesson, walk the whole path on your own address. Watch until the form appears, type your email and open the message from the shop. Check that the link opens the right material and that the consent says what you mean. Look in the spam folder too, because the first messages from a new shop sometimes land there.

Prepare the video as well. The form only accepts signups from a video at an address that starts with `https`, so a file on your computer is not enough. [PlayerStack is free and open source](https://github.com/jurczykpawel/playerstack). Pick a material that fits the lesson: a paint list after a watercolour lesson makes sense right away, a general guide does not.

Need a signup without a video? See the [form on your own page](/en/blog/formularz-zapisu-na-wlasnej-stronie/). Giving away a free chapter before you sell? Read about [emails before a launch](/en/blog/maile-przed-premiera/). You can also check [what Sellf gives you for free](/en/#feature-leads).
