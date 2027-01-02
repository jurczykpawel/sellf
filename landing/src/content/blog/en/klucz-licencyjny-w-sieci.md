---
title: "A shared license key on a forum: turn it off"
keyword: "shared license key"
description: "A shared license key is turned off in Sellf: you revoke the license, issue a new one to your buyer, and the purchase and product access stay."
topic: access
draft: true
cover:
  product: "Booking plugin"
  price: "$49"
  button: "Revoke license"
  result: "A new key"
---

To turn off a shared license key, search for the buyer by email in **Licenses**, click **Revoke license**, then give her a new key in **Issue a license manually**. The purchase and the access to the product stay. The old key stops working once the program checks the list of revoked keys.

<figure class="film">
<player-stack src="/assets/blog/klucz-licencyjny-w-sieci/film-en.mp4" poster="/assets/blog/klucz-licencyjny-w-sieci/film-en.webp" title="A new key for a buyer whose key ended up on a forum"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/klucz-licencyjny-w-sieci/film-en.webp" src="/assets/blog/klucz-licencyjny-w-sieci/film-en.mp4"></video></noscript>
<figcaption>Martin revokes Emma’s key, issues a new one, and Emma opens it in her email. The data is made up, and the key in the email is shortened.</figcaption>
</figure>

## How do you turn off a shared license key?

Martin sells a booking plugin for $49, as in the post on [selling app licenses](/en/blog/sprzedaz-licencji-do-aplikacji/). This is an example. Emma asked for help on a forum and pasted her whole key. Martin does this:

1. He opens **Licenses** and types Emma’s address into **Search email**.
2. He clicks **Revoke license** and confirms.

<figure><img src="/assets/blog/klucz-licencyjny-w-sieci/en/szukaj.webp" alt="The license list found by Emma’s email, with the revoke button" width="1440" height="339" loading="lazy"></figure>

3. In **Issue a license manually** he picks the plugin, types Emma’s address and leaves **Email the key and a link to the account. The key alone does not give access to the product.** ticked.
4. He clicks **Issue license** and confirms. In the list the new key has the source **Manual**.

<figure><img src="/assets/blog/klucz-licencyjny-w-sieci/en/nowy-klucz.webp" alt="The manual license form with the plugin and Emma’s address" width="1440" height="433" loading="lazy"></figure>

Issuing keys needs the **Pro** plan.

## What does your buyer see?

On the product page Emma first sees the status **Revoked** and no old key. After the new one is issued, she sees it there when she signs in with the same address. She also gets an email. The purchase stays, so she downloads the plugin as before and buys nothing twice.

<figure><img src="/assets/blog/klucz-licencyjny-w-sieci/en/mail.webp" alt="The email with the new license key on Emma’s phone" width="936" height="1591" loading="lazy" class="phone"></figure>

The validity of the new key counts from today, using the product setting. With a 365-day key Emma may get a later end date than she had.

If buyer emails are off, the key is still in your clipboard after you click **Issue license**. Send it yourself.

<figure><img src="/assets/blog/klucz-licencyjny-w-sieci/en/dwa-klucze.webp" alt="Emma’s two licenses: the old one revoked and the new one active" width="1440" height="253" loading="lazy"></figure>

## What about other situations?

| What happened | What you do | What the buyer has |
|---|---|---|
| The key got onto a forum by mistake | revoke and issue a new one | a new key and the same access |
| The buyer hands the key to friends after you asked them not to | revoke, talk, and you decide | access to the product, and a key only if you issue one |
| The buyer moved to another domain (when the product asks for one) | revoke and issue a key for the new domain | a key for the new domain |
| A reviewer or partner asks for a key without buying | issue a key by hand | a key that alone gives no product access |

## What do you write to your buyer?

> Hi Emma, your key is visible in a forum post, so I turned it off. The new one is in your email, just paste it into the plugin. Everything else stays the same.

## What to watch out for?

- The program has to download the list of revoked keys, or revoking changes nothing. See the [license documentation](https://docs.sellf.app/license-integration/).
- When an order holds several programs, revoking turns off all its keys. The panel names them before you confirm, and you issue a new one for each.
- A key issued by hand belongs to no order. After a refund, revoke it yourself. Refunds are covered in [a separate post](/en/blog/przyjmowanie-zwrotow/).
- A key bound to a domain works only on the buyer’s site, as long as the program checks the domain. Then a key posted on a forum is no use to anyone else.

A leak of your own signing key is a different matter, covered in the [same documentation](https://docs.sellf.app/license-integration/). More about keys in Sellf is in the [features](/en/#feature-licenses).
