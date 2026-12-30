---
title: "Verify a webhook signature from your store"
keyword: "verify webhook signature"
description: "Verify a webhook signature so your system knows a purchase message really came from your store. Four questions for your developer and a short code."
topic: integrations
draft: true
cover:
  product: "Cheese tasting"
  price: "$25"
  button: "Buy a ticket"
  result: "Only buyers on the list"
---

To verify a webhook signature is to make your system check that a purchase message really came from your store. The store signs every message with a secret that only you and your system know. A message without a good signature is rejected.

<figure class="film">
<player-stack src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/film-en.mp4" poster="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/film-en.webp" title="Is this purchase real?"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/film-en.webp" src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/film-en.mp4"></video></noscript>
<figcaption>Sample data. The guest list is a small server written for this film.</figcaption>
</figure>

## How do you verify a webhook signature?

A webhook is a message your store sends by itself after a purchase, to your system’s address. As an example: Oliver sells cheese tasting tickets for $25, and his guest list adds every buyer. Without a check, anyone who learns the address could send a made-up purchase and join for free.

1. Open **Webhook Integrations** and click **Add Endpoint**.
2. Enter your list’s address and tick **Purchase Completed**.

   <figure><img src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/en/endpoint.webp" alt="A new webhook with the guest list address and the Purchase Completed event" width="931" height="480" loading="lazy" class="phone"></figure>

3. After creating it, copy the **Signing Secret** and give it to your developer. You see it in full only once.
4. Click **Send Test** to check that your system accepts the message.

Webhooks work after [registering your store for free](/en/#pricing). After buying a ticket, the person appears on the list:

<figure><img src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/en/lista.webp" alt="The guest list with the buyer added after buying a ticket" width="931" height="480" loading="lazy" class="phone"></figure>

And here somebody sent a made-up purchase message to the same address:

<figure><img src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/en/odrzucone.webp" alt="The guest list with a rejected: bad signature entry" width="931" height="480" loading="lazy" class="phone"></figure>

## What should you ask your developer?

- **Do you check the signature on the original content?** So nobody can change the amount or the address on the way.
- **Do you reject old messages?** The signature includes the sending time, so a captured message is useless five minutes later.
- **Does the same message a second time add nothing?** The store may send it again, and each one has a delivery number. The list should keep one person, not two.
- **Where do you keep the secret?** On the server, not in the page code or a chat.

If the secret ends up in the wrong hands, choose **Generate new secret** when editing the webhook. The old one stops working at once, so give the new one to your developer right away.

## What does it look like in code?

This part is for your developer. The `X-Sellf-Signature` header looks like `t=<seconds>,v1=<HMAC-SHA256>`, and the signed text is `<t>.<original content>`. The delivery number is in the `X-Sellf-Delivery-Id` header and in the `id` field.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function isFromShop(rawBody, header, secret) {
  const [t, v1] = [/t=(\d+)/, /v1=([0-9a-f]+)/].map((part) => String(header).match(part)?.[1]);
  if (!t || !v1 || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const given = Buffer.from(v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

A ready example and the rest of the rules are in the [webhook docs](https://docs.sellf.app/webhooks/).

## What if you have no developer?

Import the ready [sellf-webhooks-handler](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-webhooks-handler.json) template into n8n. It checks the signature, rejects messages older than five minutes and skips repeats. One option has to be switched on in n8n, as the [template notes](https://github.com/jurczykpawel/sellf/tree/main/n8n#shared-setup) describe.

For what purchase messages are good for, see [adding buyers to your email list](/en/blog/po-zakupie-klient-na-liscie-mailowej/). If your developer also needs to read data from the store, start with [an API key for your developer](/en/blog/dostep-dla-programisty-bez-hasla/). For a key given to an AI program, see the [AI agent for your store](/en/blog/agent-ai-w-sklepie/). The [feature list](/en/#features) shows what else your store can do.
