---
title: "Add buyers to your email list automatically"
keyword: "add buyers to your email list"
description: "Add buyers to your email list right after they pay: Sellf passes the address to n8n or Make, and they add it to your newsletter list. Here is the setup."
topic: integrations
cover:
  product: "Household budget e-book"
  price: "$12"
  button: "Buy the e-book"
  result: "Buyers join your list on their own"
draft: true
---

To add buyers to your email list without retyping, connect Sellf to n8n or Make. After every sale Sellf sends the buyer’s address there, and they add it to your newsletter tool. Sellf itself does not send email campaigns.

<figure class="film">
<player-stack src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-en.mp4" poster="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-en.webp" title="Buyers on your email list with Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-en.webp" src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-en.mp4"></video></noscript>
<figcaption>From connecting n8n to a successful test, with a sample address and sample data.</figcaption>
</figure>

Ola sells a household budget e-book for $12. At 100 sales a month she was copying 100 addresses by hand. After one setup every buyer lands on the “customers” list right after paying. This is an example, and your sales depend on you.

Start with the free Registered licence, because you need it to add the connection. After registering, paste the key in **Settings**, on the **License** tab, in the **License Key** field.

## How to add buyers to your email list

1. In n8n create a new automation, start it with the Webhook block set to POST, publish it and copy the production URL. In Make this block is called Custom webhook.
2. In the Sellf admin panel open **Webhooks** and click **Add Endpoint**.
3. Paste the address into **Endpoint URL** and, under **Events**, select **Purchase Completed**.

   <figure><img src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/en/krok-1-endpoint.webp" alt="New webhook: the n8n address and the Purchase Completed event selected" width="931" height="2182" loading="lazy" class="phone"></figure>

4. Click **Create**. You will see a signing secret. Save it right away where you keep your passwords, because Sellf shows it in full only once.
5. Click **Send Test**, pick the **Purchase Completed** event and check in the **Executions** tab in n8n that the sample purchase arrived.

   <figure><img src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/en/krok-3-dostawa.webp" alt="Webhook logs with a successful Purchase Completed delivery" width="895" height="586" loading="lazy" class="phone"></figure>

6. Add a second block in n8n or Make: your newsletter tool. Choose the list in it and, as the address, pick the `email` field from the sample purchase.

n8n has ready blocks for MailerLite and Mailchimp, among others. You connect Listmonk with the HTTP Request block, and the [Listmonk documentation](https://listmonk.app/docs/apis/subscribers/) lists the fields it needs. After the test, remove the sample address from the list.

## What the buyer sees

They pay and get the e-book as before. If your list asks people to confirm the sign-up, they also receive a message with a link to click.

## What to watch out for

A purchase is not newsletter consent. Messages about an order and marketing campaigns are different things, so send campaigns to people who agreed to them.

When a returning customer buys again, the address is already on the list and your tool may answer that it knows it. Tell the automation to carry on in that case. If you keep a separate list for each product, add the person to the new one.

Keep the n8n address to yourself, because anyone who knows it could add a fake buyer. The secret you saved lets you check that a message came from your shop. The [webhook documentation](https://docs.sellf.app/webhooks/) explains how to turn that on.

Before you start, also follow the short instructions for [automatic retries](https://docs.sellf.app/webhooks/#operator-setup). Sellf then sends the address again if n8n does not answer at that moment.

**Purchase Completed** covers one-time purchases. For free materials select **Lead Captured (Free Product)**, and for subscriptions the subscription events.

See [connections with other tools among Sellf features](/en/#feature-webhooks) and [Sellf licences](/en/#pricing).
