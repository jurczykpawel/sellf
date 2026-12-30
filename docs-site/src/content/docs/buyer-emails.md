---
title: Buyer emails
description: Deliver buyer notifications through signed webhooks or the optional Supabase channel.
---

Sellf sends signed business webhooks by default. Your integration builds and sends buyer emails. Set up [Mailstack](https://github.com/jurczykpawel/mailstack) — free for sending emails — or use your own receiver.

Supabase Auth still sends sign-in and email-confirmation links. A guest who has paid gets a plain authentication link even when transactional emails are disabled. The link claims the purchase and opens the buyer's product; order content is delivered separately through webhooks. Free-product login and ordinary sign-in work the same way.

After a guest pays for a subscription, the checkout confirmation requests the first access email even if the invoice is already recorded. A new buyer opens the link to confirm their address and activate access.

A guest who pays and closes the payment tab before the confirmation page loads still gets the first access email. The recorded payment (a one-time purchase or the first subscription invoice) schedules it in the authentication-mail queue, due 10 minutes later, to the address stored with the payment. If the confirmation page sends the link first, in either language, the scheduled email is not sent, so the buyer gets one email. A payment that Stripe delivers again does not schedule a second email. A scheduled email is dropped if the payment is fully refunded or disputed before it is due; a partial refund keeps it. If the email cannot be scheduled (for example, the database is briefly unavailable), the order stays in fulfillment: the purchase.completed webhook and the invoice wait until Stripe delivers the payment again or the buyer's confirmation page retries it. It is not scheduled for a buyer who already has a confirmed account, or for a product that issues a license key, whose license email carries the sign-in link. Bank transfer orders keep their own order emails.

In **Settings → Store → Buyer emails**, enable **Send buyer emails through Supabase** to use Sellf's existing templates. This consumes the free Supabase email allowance faster and may require a paid plan. Sellf does not configure a separate SMTP service. On upgrade, existing installations keep this option enabled so buyer messages do not stop unexpectedly. New installations default to off. You can turn it off after connecting and testing your receiver. Pending retries follow the current setting: purchase-access retries become plain sign-in links; notification-only retries are skipped.

If a dispute opens before Sellf sends the license keys, delivery waits until you win. With Supabase buyer emails enabled, guests and buyers with accounts receive one email with a sign-in link and all restored keys, including those for bundle components and order bumps. Sellf waits for the full set of keys even if the 10-minute window has passed, for up to 3 days from the payment (the time Stripe retries an unfinished payment notification); after that it emails the keys that exist. Winning a later dispute does not resend keys already emailed by Sellf. For orders placed before version 2026.11.0, Sellf may email the key for the first time after a win, even if your integration already sent it.

The confirmation page waits up to about 8 seconds for the payment to be recorded, so the first access email normally leaves at once with the product, the order bumps added at checkout and the amount, which covers them. When a recorded payment is still being fulfilled after that wait, its first access email waits in the authentication-mail queue, and the confirmation page says the purchase is paid and the login link follows as soon as the purchase is saved, usually within a minute (the gateway answers `{ ok: true, deferred: true }`) instead of reporting the link as sent. Once fulfillment finishes, delivery reads the current purchase details and includes the product and paid amount when buyer emails are enabled. This applies to subscriptions and one-time purchases, including a buyer's first email confirmation. While the purchase is still being stored, the queued email is checked again about every 20 seconds (the built-in worker runs these checks on time, and they do not use up delivery attempts) for up to 30 minutes; other refused sends are first retried after two minutes. If the purchase is fully refunded or lost in a dispute before the queued email is delivered, the email is dropped instead of inviting the buyer to their purchased products; a partial refund keeps it. Keep the retry worker running as described below.

## Mailstack example

Create a Sellf webhook endpoint pointing at your Mailstack receiver:

```text
https://your-mailstack.example/v1/hooks/sellf
```

Configure the same signing secret at both ends. Subscribe to `purchase.completed`, `order.placed`, `order.payment_reminder`, `order.cancelled`, `order.participants_needed`, `license.issued` (Pro) and `refund.issued` as needed. Webhook registration requires a Registered license; existing endpoints continue working. See [webhooks](/webhooks/) for signature verification, retries and the complete payload contract.

| Message | Event |
| --- | --- |
| Receipt / payment received | `purchase.completed` (Stripe or bank transfer) |
| Transfer instructions | `order.placed` |
| Payment reminder | `order.payment_reminder` |
| Cancellation with reason | `order.cancelled` |
| Missing participants (two stages) | `order.participants_needed` |
| License delivery | `license.issued` with `licenseKey` — the only event for the license-key email. Sellf emits exactly one per issued license (purchase, free grant, manual, API). `purchase.completed.licenses[]` is informational for integrations; do not send a key email from it. |
| Refund | `refund.issued` |

The receiver must deduplicate by delivery id, validate the signature and send to `customer.email`. Participant links and license keys are confidential delivery data: exclude them from application logs. Transactional messages must not be repurposed as marketing subscriptions.

Mailstack mappings/templates are managed separately in the Mailstack project. Confirm support for the selected events there before turning off Supabase delivery. Avoid enabling equivalent email automation in both channels unless duplicate emails are intentional.

**Resending a sign-in link.** A new link replaces the previous one, so an older link stops working once a newer one is sent. Sending is limited by Supabase Auth's minimum interval between two emails to the same address (`GOTRUE_SMTP_MAX_FREQUENCY`; 60 seconds unless your Supabase project sets another value, 1 second on the local Supabase CLI stack) and by Sellf's daily limit of sign-in mails per inbox and network (below).

## Delivery limits and pending mail

A visitor's requests for sign-in mails are limited to **5 a day per inbox and network** and **20 a day per inbox** in total. Mails from the retry queue count only against the total of 20. Address variants delivered to the same inbox, including plus tags and Gmail dots, share these limits. They are separate from Supabase Auth and SMTP-provider limits. A queued message that hits the daily limit waits until the limit window resets (00:00 UTC for the database limiter, 24 hours for Upstash) without consuming a retry attempt; the payment page shows that time. Once the login link for a purchase was delivered (by the confirmation page or the queue), opening or refreshing the confirmation page again does not send or queue it again; the page offers **Resend login link** instead. The confirmation page URL contains the order ID, so a visitor who is not signed in sees only a masked address (for example `j***@e***.com`), and the link is always sent to the address stored with the paid order, in the language of that order (the shop default when the order has none), whatever language the page was opened in. The buyer's address and name are added to the one-time offer or thank-you redirect only on the first return from payment or for the signed-in buyer; once a login link for the purchase was sent, queued or refused, a later visit forwards neither.

The authentication-mail queue makes up to six retry attempts. A successful access or license grant stays successful while its email waits. For API grants, inspect `license.email_pending` and `license.email_retry_at`; `POST /api/v1/licenses` uses `emailPending` and `emailRetryAt`. Sellf's own license email states the key's validity date for a time-limited key on every path (purchase, free product, manual and API). Repeating **Grant access** can resume an abandoned license email. For a purchase with a license, the license email also carries the sign-in link, so the confirmation page sends no separate link; its **Resend login link** button does send one (before 2026.12.2 it reported success without sending), also when the mail provider refuses it at first and it waits in the queue (before 2026.12.4 the queue dropped it). When an access end moves earlier, the replaced license gets a new key, and Sellf emails that key once through the same queue; when the end moves later, Sellf emails the re-signed key with its new validity date once per new end (from 2026.12.2; before, no email). Saving the same end again sends nothing. See [SMTP and the retry schedule](/email-setup/).

On a long-running production server, the app checks the queue every minute. For deployments without a persistent process, schedule `/api/cron?job=auth-mail-retry` every minute with `Authorization: Bearer <CRON_SECRET>`. Keep that credential in the scheduler's secret store. This job is separate from webhook delivery retries.

## Recovering access after payment

After requesting a fresh sign-in link successfully, the login page clears the previous expired-link warning. A refused send keeps that warning visible.

Withdrawing or archiving an offer after checkout has started does not cancel a completed payment: its confirmation page still offers a sign-in link, and confirming that email claims the paid product. The offer remains unavailable for new purchases.

In **My purchases**, subscription cards retain the purchased name, price, currency and billing cadence when an offer is deactivated or archived. **Cancel subscription** asks for confirmation first; the subscription stops renewing and stays active until the end of the paid period. Completed payments are labelled **Paid**; an order with part of its amount refunded is labelled **Partially refunded**.

A paused offer keeps its recorded purchase and access in the buyer library, with a paused message instead of an unavailable content link. Archived content remains open to its buyers. For subscriptions created before this update, the summary uses the first saved positive paid invoice amount (including its VAT and discounts); if no paid invoice exists, it uses the catalogue terms available during the update.

The page after payment sends the sign-in link by itself only for 7 days after payment. Later, the buyer presses **Resend login link**.

The address of the one-time offer shown after a purchase carries the discount code, not the buyer's e-mail or name. The buyer's own browser receives them in a short-lived cookie, so the field is filled there and empty for anyone who opens a copied link. A browser without cookies shows the offer with an empty e-mail field. The offer is tied to the address the buyer paid with; capital and small letters are treated as the same address. Every offer checkout has a **No, thanks** link, whatever the product's checkout template: it opens the cheaper offer when one is configured and otherwise returns to the purchase.

## Refund decisions

A note you enter when approving or rejecting a request (panel or API `admin_response`) is shown to the buyer in **My purchases**, under the request's status. Decisions taken before 2026.12.7 stay private. Taking a decision back hides the note.

Buyers check a refund request’s status in **My purchases**. Sellf does not send a native Supabase email for approval or rejection. Optional decision emails depend on the seller’s webhook receiver: `refund.request_approved` and `refund.request_rejected` describe the decision; `refund.issued` describes the processor refund. Enabling Supabase buyer emails alone does not enable decision notifications. The request modal therefore does not promise an email response.

## Sign-in link limits and language

Sellf counts sign-in mails per inbox and network: 5 a day for mails requested from one network and 20 a day for the inbox in total (address variants that reach one inbox share both). Mails the shop sends by itself, including queued deliveries, count only against the total. When the allowance is exhausted, sign-in forms show that cause and a retry time in the current language, and the confirmation page's resend button names that time instead of counting seconds. The gateway returns HTTP 429 with `code: address_rate_limited` and `Retry-After` in seconds. The database daily window resets at 00:00 UTC; for Upstash, the suggested retry is conservatively 24 hours later. Existing IP (5 sign-in link requests per 15 minutes) and Auth-provider limits remain unchanged; past the IP limit the confirmation page's login link for a paid order is queued and delivered automatically, while other requests are refused. The same queue catches a purchase mail that the Auth mail provider itself refuses (for example its own send limit, HTTP 429) or fails to send: it is retried automatically instead of being lost. Ordinary sign-in links preserve the requested Polish or English language and the role-based destination. Email-confirmed forms open the destination in the language saved with the submission, including on another device or with different language cookies. Explicit product-access destinations retain their own language.

## Why do I sometimes see a button

Some mail programs open every link in a message before the person does, to check it for viruses (Microsoft Outlook and Hotmail do this). A sign-in link works only once, so that automatic check used it up and the buyer saw "link expired".

Sellf now ties the link to the browser that asked for it. A browser gets a small cookie on any Sellf page, and a link requested from that browser carries a fingerprint of it: on the login page, in a free product's form or on the payment confirmation page. Opening the link in the same browser signs the buyer in at once, with no extra click. Opening it anywhere else (the phone's mail app, another computer, a scanner) shows a page with one **Sign in** button. The scanner does not press it, so the link stays valid; the buyer presses it and is signed in. The button also appears for emails that are not tied to the buyer's browser: the embedded free-product form on your own site, a purchase in the embedded paid checkout on another site, lead forms, bank transfer, license and participant emails, and links re-sent from the queue.

A buyer who is already signed in to the link's own account in that browser (for example opening the license or bank transfer email on the computer they bought from) skips the button and goes straight to the product; so does anyone signed in when the link was already used or replaced by a newer one. If the browser is signed in to a different account (an admin or a family member opening a buyer's email), Sellf does not send them on as that account: the page with the **Sign in** button names both the account currently signed in and the account the link signs in to (if Sellf cannot read the latter, only the current one), and pressing the button switches the browser to the link's account (from 2026.12.4; before, the browser went on as the signed-in account and the link stayed unused). An expired link behaves differently: in a browser signed in to another account it shows the same page, and after the press the buyer sees that the link has expired, with a field to request a new one. If the button cannot be used (too many presses from one network within 15 minutes, a damaged link, or a form sent from another site), the buyer lands on the login page in the link's language with an explanation and a field to request a new link, not a technical error; after the press limit the link itself is still valid. On an HTTPS shop the cookie is named `__Host-sf_ml_dev`, which browsers accept only from the shop's own address, so another subdomain of the same domain cannot plant it; the older `sf_ml_dev` name is not read there.

The link sent after a payment belongs to the browser that placed the order, not to whoever opens the payment page: an order placed elsewhere (embedded checkout, or one saved before the update) gets a link with the button. A visitor who is not signed in sees on the button page which account the link signs in to, with the address masked (`j***@e***.com`).

Nothing to configure. Sellf records only how many links were opened with and without the match (`device=bound` / `device=unbound` in the server log), never the link itself.

## Order details in account mails

Product names, amounts, transfer details, order links and license keys appear in a mail only when your shop prepared that mail. They are removed from the buyer's account right after each send, also when the mail service refuses it. A sign-in link requested with just an address is always a plain link; the payment page asks with the order number and still gets the full purchase mail.

## Account mail templates after an update

The **Change email address**, **Reset password** and **Invite user** templates changed in 2026.12.6: their button opens the shop's `/auth/callback`, where the person confirms with a button, so a mail scanner cannot use the link. Sellf cannot replace templates in your Supabase project. After updating, install `email-change.html`, `recovery.html` and `invite.html` again (see [E-mail setup](/email-setup/)) and check that **Site URL** is your shop's address. Your own templates with `{{ .ConfirmationURL }}` keep the old behaviour.

2026.12.7 changes `confirmation.html` and its subject: a new buyer's first mail is about the purchase or order, names the shop and has an **Open your purchase** button. Install both again. The product appears in the mail while **Supabase buyer emails** is on, or when the mail confirms consent to immediate delivery.

2026.12.8 changes all five templates and their subjects: they show your logo and shop name, also with buyer emails off. Install all five again.

The confirmation of a consent to immediate delivery is sent once per order even when buyer emails are off. See [Custom checkout](../custom-checkout/#consent-to-immediate-delivery).
