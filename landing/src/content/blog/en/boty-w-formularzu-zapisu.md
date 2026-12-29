---
title: "Stop bot signups: keep fake emails off your list"
keyword: "stop bot signups"
description: "Stop bot signups in Sellf with ALTCHA or Turnstile protection and a block on temporary email addresses. See what the shop does and what it cannot do."
topic: funnels
draft: true
cover:
  product: "Free guide"
  price: "$0"
  field: "e-mail"
  button: "Send Magic Link"
  result: "Temporary address refused"
---

To stop bot signups in Sellf, you use two things: protection against bots and a block on temporary email addresses. On top of that, only someone who clicks the link in their inbox opens your guide.

<figure class="film">
<player-stack src="/assets/blog/boty-w-formularzu-zapisu/film-en.mp4" poster="/assets/blog/boty-w-formularzu-zapisu/film-en.webp" title="Bots and temporary addresses in a sign-up form"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/boty-w-formularzu-zapisu/film-en.webp" src="/assets/blog/boty-w-formularzu-zapisu/film-en.mp4"></video></noscript>
<figcaption>The shop audit, a 10-minute mailbox address and a real reader signing up, with made-up data.</figcaption>
</figure>

## How do you stop bot signups and fake addresses?

Martha gives away a free guide to houseplants. Her list grows, but part of it is random strings and 10-minute mailboxes. The shop defends itself in several places at once.

1. **Protection against bots.** Sellf knows two: ALTCHA and Cloudflare Turnstile. ALTCHA runs on your server with no account at another service. Whoever sets up your shop adds one setting: `ALTCHA_HMAC_KEY`. Turnstile needs a free Cloudflare account and two keys. Without either one, a live shop sends nobody a link.
2. **Checking.** Open **Settings**, the **System** tab, and find **Security Audit**. The results show up by themselves. Open the **Captcha (bot protection)** check. After changing settings, click **Run again**.
3. **Temporary addresses.** The block works right after installation. The shop ships with a list of throwaway mailbox domains and refuses them on the free product, the waitlist, sign-in and paid checkout. You can add or allow domains as the [configuration guide](https://docs.sellf.app/configuration/) shows.

<figure><img src="/assets/blog/boty-w-formularzu-zapisu/en/krok-1-audyt.webp" alt="Security audit with a passed bot protection check" width="878" height="266" loading="lazy" class="phone"></figure>

After this audit Martha knows the protection is on.

## What does the person signing up see?

With ALTCHA the browser solves a small task by itself. The reader does not hunt for traffic lights in photos. She types her address and clicks **Send Magic Link**.

When the address belongs to a throwaway mailbox, the form shows “Invalid or disposable email address not allowed”.

<figure><img src="/assets/blog/boty-w-formularzu-zapisu/en/krok-2-odmowa.webp" alt="The free guide form refuses a temporary address" width="902" height="485" loading="lazy" class="phone"></figure>

With a permanent address, an email with a link arrives. After one click the reader has the guide.

<figure><img src="/assets/blog/boty-w-formularzu-zapisu/en/krok-3-poradnik.webp" alt="The open guide after clicking the link in the message" width="1046" height="298" loading="lazy" class="phone"></figure>

## How many tries are there?

The shop accepts 5 link requests in 15 minutes from one network. It sends at most 5 such emails a day to one address from that network. The waitlist has its own limit.

You can also turn on CAPTCHA in Supabase sign-in, which the shop runs on. It closes the way for someone who skips your form and talks to the sign-in service directly. It takes Turnstile or hCaptcha, not ALTCHA. The steps are in the [email setup guide](https://docs.sellf.app/email-setup/).

## What can no protection do?

A person can type someone else’s address, or an invented one, at a real domain. A captcha will not notice. That is why access goes through a link sent by email.

If nobody clicks, the shop keeps an account with an unconfirmed address and no access to the guide. The new sign-up is not sent to your email tool either. The waitlist is different: there is no link to click there, so turn on sign-up confirmation in your email tool.

## What do bots cost your list?

An example of a list collected with an unprotected form. You have 200 sign-ups and 60 of them are bots. You send a message and 56 people open it. Counted against 200 addresses that is 28%. Counted against the 140 real ones it is 40%. With dead addresses on the list you cannot tell whether the subject line was weak or nobody was there. If your email tool charges by the number of contacts, you pay for those 60 too.

Read more about giving something away for an email in [free access without a card](/en/blog/darmowy-dostep-bez-karty/). Before a launch, a [waitlist](/en/blog/lista-oczekujacych-przed-kursem/) and [emails before launch](/en/blog/maile-przed-premiera/) help. See [what comes with Sellf](/en/#pricing).
