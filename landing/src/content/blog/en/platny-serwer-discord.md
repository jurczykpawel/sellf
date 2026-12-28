---
title: "How to run a paid Discord server outside the US"
keyword: "paid discord server"
description: "Run a paid Discord server from the UK or anywhere outside the US. See how a $9 book club handles invitations, private channels and cancellations."
topic: integrations
cover:
  product: "Book club"
  price: "$9/month"
  button: "Join"
  result: "Invitation"
draft: true
---

You can run a paid Discord server from the UK or elsewhere outside the US by selling memberships on your own site. Show the invite after payment and give paying readers a role that opens the private channels.

<figure class="film">
<player-stack src="/assets/blog/platny-serwer-discord/film-en.mp4" poster="/assets/blog/platny-serwer-discord/film-en.webp" title="How to run a paid Discord server outside the US"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/platny-serwer-discord/film-en.webp" src="/assets/blog/platny-serwer-discord/film-en.mp4"></video></noscript>
<figcaption>From Kate’s product editor to the invitation a reader sees after paying. Sample data.</figcaption>
</figure>

## Does Discord take payments itself?

Yes, but [Server Subscriptions](https://creator-support.discord.com/hc/en-us/articles/10424143128343-Creator-Revenue-FAQ) require the server owner to live in the United States and have a US bank account and US identification. A dollar account alone won’t qualify you.

Discord’s split gives you $9 out of every $10 before other fees. Discord keeps $1. Purchases in the iOS app carry an additional 30% Apple fee. See [Discord’s fee breakdown](https://creator-support.discord.com/hc/en-us/articles/10423011974551-Server-Shop-For-Server-Owners-and-Admins).

## How do I set up a paid Discord server for $9 a month?

Take Kate’s book club as an example. Readers vote on next month’s book and meet on Discord on the last Thursday of the month. With 30 readers paying $9 each, Kate takes in $270 a month before fees and taxes.

1. Kate adds a product called “Book club” in Sellf and picks **Subscription**. She enters $9 under **Recurring price** and sets **Billing interval** to **Month**. Here’s the [full subscription setup](/en/blog/sprzedaz-abonamentu/).
2. She creates a [Discord invite](https://support.discord.com/hc/en-us/articles/208866998-Invites-101). She can limit how long it works and how many people can use it. If she allows 30 uses, she’ll need to check the link before the next reader joins.
3. Under **What the buyer gets**, she clicks **Add Content Item** and selects **Text (Markdown)**. She pastes the invite and tells readers who to contact when they arrive. The public description gives the meeting date and club rules.
4. She tests the purchase on her phone with a different email address. She checks that the price is visible before payment and that the invite appears after she pays by card and confirms her email.

<figure><img src="/assets/blog/platny-serwer-discord/en/krok-1.webp" alt="Invitation text and preview in Kate’s product editor" width="826" height="766" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/platny-serwer-discord/en/krok-2.webp" alt="Book club checkout on a phone at $9 a month" width="1056" height="1294" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/platny-serwer-discord/en/krok-3.webp" alt="Discord invitation and joining instructions after purchase" width="917" height="451" loading="lazy" class="phone"></figure>

Only buyers with active access can see that content. When a subscription ends, Sellf closes access in the shop. You or your automation remove the role on Discord.

## How do I let only paying members in?

Suppose a reader forwards the invite to a friend. The link is the same for everyone, so both can join the server. Kate sets up a single **#welcome** channel for newcomers. Only people with the **Reader** role can vote or join the book discussion.

Kate asks each reader to send their Discord username from the email address they used at checkout. That keeps email addresses out of the public channel. She checks the purchase, assigns the role and records the username alongside the email address.

## What if someone stops paying?

A reader clicks **Cancel subscription** in **My Purchases** on Monday. They’ve paid through Friday, so they can still attend Thursday’s meeting. Kate checks cancellations once a week and sets a reminder to remove each role when the paid period ends.

To automate this with the free Registered licence, open **Webhook Integrations**, click **Add Endpoint** and select **Subscription Canceled**. When the subscription ends, a tool such as n8n can [receive the message from Sellf](https://docs.sellf.app/webhooks/) and remove the role if you’ve matched the buyer to their Discord account.

## When would Patreon or Whop be easier?

If dozens of members come and go every month, matching accounts by hand can take longer than preparing the discussion. [Patreon](https://support.patreon.com/hc/en-us/articles/213552323-Setting-up-Discord-for-your-members) assigns Discord roles by membership tier. On [Whop](https://docs.whop.com/memberships-and-access/access-discord-server/access-a-discord-server), readers connect their Discord account and join through their membership.

Compare [Patreon costs](/en/blog/alternatywa-dla-patreon/) and [Whop fees](/en/blog/alternatywa-dla-whop/) or explore [Sellf subscriptions](/en/#feature-subscriptions).
