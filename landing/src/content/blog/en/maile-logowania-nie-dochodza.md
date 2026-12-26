---
title: "Login emails going to spam after checkout?"
keyword: "emails going to spam"
description: "Are login emails going to spam or missing altogether? Connect your own email service to Supabase, test a purchase with Gmail and reply to your buyer."
topic: funnels
cover:
  product: "Weekly planner"
  price: "$7"
  button: "Resend login link"
  result: "Anna opens her planner"
draft: true
---

Login emails going to spam? Verify your domain with your email provider. If buyers get nothing at all, check whether you still use the Supabase test service, connect your own email provider and send a test link to Gmail.

<figure class="film">
<player-stack src="/assets/blog/maile-logowania-nie-dochodza/film-en.mp4" poster="/assets/blog/maile-logowania-nie-dochodza/film-en.webp" title="Sending a second login link in Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/maile-logowania-nie-dochodza/film-en.webp" src="/assets/blog/maile-logowania-nie-dochodza/film-en.mp4"></video></noscript>
<figcaption>Anna resends the link and opens her planner. All data is made up.</figcaption>
</figure>

## Why are emails going to spam or missing altogether?

| What you see | Likely cause | What to try |
|---|---|---|
| You get the link but none of your customers do | The test service is still on | Connect your email provider to Supabase |
| The message lands in spam | Gmail may have trouble verifying the sender | Check your domain records |
| The first few orders went through, then emails stopped on launch day | You may have hit an hourly cap | Check both Supabase and your provider |
| The email arrived but the link expired | A company mail scanner may have opened it | See [how work email handles login links](/en/blog/maile-logowania-w-firmowej-poczcie/) |

Say Lena sells a weekly planner for $7. Yesterday she bought a copy herself. The link arrived straight away. Today Anna writes, “I paid for the planner but I can’t find the email. I even checked spam.”

Lena used the address she set up the store with. The [built-in Supabase email service](https://supabase.com/docs/guides/auth/auth-smtp) sends up to two messages an hour, and only to members of the project team. Waiting another hour won’t help Anna.

## How does Lena test delivery to Gmail?

1. She signs up with an email provider that handles order confirmations. She picks an address on her domain and sets the sender name to “Lena’s Shop”. Anna will recognize it from checkout.
2. She opens her domain settings and adds the records her provider lists. Think of a signature and a stamp on a letter. They help [Gmail](https://support.google.com/mail/answer/81126?hl=en) check who sent it. Look for SPF, DKIM and DMARC in your provider’s instructions.
3. In Supabase she turns on custom SMTP and enters the details from her provider. She turns off click tracking for login messages because it can rewrite the link. Here are [the fields and both email templates](https://docs.sellf.app/email-setup/).
4. She makes a [test purchase](/en/blog/test-zakupu-przed-startem/) with a Gmail address outside her team. On her phone she checks which folder the message landed in, opens the link and tries downloading the planner.

You do this once outside [Sellf](/en/#features), in Supabase and with your email provider. Nobody can guarantee that every message will land in the inbox.

## How many orders do you expect in the first hour?

Custom SMTP starts at 30 emails an hour even on the free Supabase plan. If half of the 80 people on your waiting list buy at launch, you’ll need 40 emails right away. Raise the limit before launch and leave room for repeat requests.

If a limit holds up a purchase email and Sellf queues it, Anna sees a message saying she can close the page. Sellf will try again automatically. Each address can receive up to five login emails a day. Once Anna reaches that limit, the page tells her when sending can resume.

## What can you tell Anna?

If only one buyer reports a missing link, [check the address on the payment](/en/blog/klient-zaplacil-i-nie-ma-dostepu/) first. If it matches, try this reply.

> Hi Anna, I can see your payment for the planner. Could you check spam and search your mailbox for “Lena’s Shop”? If nothing comes up, go back to the page you saw after paying. Once the one-minute countdown ends, click **Resend login link**. Open the newest message. If it still hasn’t arrived, let me know. You don’t need to pay again.

<figure><img src="/assets/blog/maile-logowania-nie-dochodza/en/krok-1-link.webp" alt="Anna’s email address and the Resend login link button after checkout" width="994" height="516" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/maile-logowania-nie-dochodza/en/krok-3-produkt.webp" alt="The open planner after clicking the link in the email" width="1056" height="660" loading="lazy" class="phone"></figure>
