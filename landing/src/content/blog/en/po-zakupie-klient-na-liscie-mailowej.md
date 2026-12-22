---
title: "Add buyers to your email list automatically"
keyword: "add buyers to your email list"
description: "Add buyers to your email list right after they pay: a Sellf webhook sends the address to n8n or Make, which adds it to Listmonk. Here is the setup."
topic: integrations
cover:
  product: "Household budget e-book"
  price: "$12"
  button: "Buy the e-book"
  result: "Buyers join your list on their own"
draft: true
---

To add buyers to your email list without retyping, set up a Sellf webhook for the **Purchase Completed** event and send it to n8n or Make. From there the address goes to Listmonk or another newsletter tool. Sellf itself does not send email campaigns.

Ola sells a household budget e-book for $12. At 100 sales a month she was copying 100 addresses by hand. After one setup every buyer lands on the “customers” list right after paying. This is an example, and your sales depend on you.

Start with the licence. Creating webhooks requires the free Registered licence. After registering, paste the key in **Settings**, on the **License** tab, in the **License Key** field.

## How to add buyers to your email list

1. In n8n add a Webhook node that accepts POST, publish the workflow and copy the production URL. In Make, a Custom webhook does this job.
2. In the Sellf admin panel open **Webhooks** and click **Add Endpoint**.
3. Paste the address into **Endpoint URL** and, under **Events**, select **Purchase Completed**.
4. Click **Create**. Copy the signing secret right away, because Sellf shows it in full only once.
5. Click **Send Test**, pick the **Purchase Completed** event and check in the **Executions** tab in n8n that the data arrived.

In n8n the buyer’s address is in `body.data.customer.email` and the product name is in `body.data.product.name`. The next step is an HTTP Request node that sends Listmonk `POST /api/subscribers` with `email`, `name`, `status: "enabled"` and `lists` with your list number. It signs in with an API user token from Listmonk. If the buyer gave no name, put the address into `name`.

If you prefer Make, add an HTTP module after the Custom webhook with the same request to Listmonk. The test sends sample data, so remove the test address from the list afterwards.

## What the buyer sees

They pay and get the e-book as before. If your Listmonk list uses double opt-in, they also receive a message asking them to confirm. Do not set `preconfirm_subscriptions` in that case, because that field skips the confirmation.

## What to watch out for

A purchase is not newsletter consent. Messages about an order and marketing campaigns are different things, so send campaigns to people who agreed to them.

Sellf may deliver the same event more than once. Listmonk rejects a second add of the same address with a 409 error. Treat that as done in your workflow. You get the same error when a returning customer buys another product, so if you keep a list per product, handle it by adding them to the list.

The n8n webhook address is public. Check the `X-Sellf-Signature` header with the secret you saved, so nobody can add fake buyers. The webhook documentation explains how the signature is built.

Set up a cron job on your server that retries failed deliveries every minute. Without it Sellf sends each event only once. The webhook logs show the result of every attempt.

**Purchase Completed** covers one-time purchases. For subscriptions add their events, and for free materials the `lead.captured` event.

See [webhooks among Sellf features](/en/#feature-webhooks) and [Sellf licences](/en/#pricing).
