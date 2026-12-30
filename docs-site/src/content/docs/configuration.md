---
title: Environment configuration
description: Runtime URL and service configuration for Sellf.
---

Set `SITE_URL=https://your-store.example` in Sellf's runtime environment (for example,
`admin-panel/.env.local`). Use the public origin without a path. Emails, checkout,
metadata and sitemap use this URL even in prebuilt releases. Restart the application
to apply changes; rebuilding is unnecessary.

Resolution order is `SITE_URL`, then `MAIN_DOMAIN` (HTTPS; localhost uses HTTP), then
legacy `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_APP_URL` read at
runtime. Release installations do not need the `NEXT_PUBLIC_*` URL variables.
Placeholders are rejected; production refuses to boot without a usable public origin.
Browsers receive configuration through `/api/runtime-config`; browser redirect checks
compare against the current page's origin.

Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and Stripe keys
at runtime. If the server reaches Supabase over an internal network, set
`PUBLIC_SUPABASE_URL` to its browser-reachable URL. Missing runtime configuration
produces an authentication error rather than a connection to a dummy host.

In Supabase Auth, set **Site URL** to the shop and add only `https://your-store.example/auth/callback**`
and `https://your-store.example/pl/auth/callback**` to **Redirect URLs**. Sellf guarantees an absolute
callback with a query because email templates append `&token_hash`. Keep that template
format. Supabase's redirect allowlist is independent of Sellf; the application cannot
cheaply inspect it at startup. Verify the actual delivered email after configuration.
Supabase substitutes its Site URL when rejecting a redirect, which can break the link.

CI scans the release artifact for placeholders before packaging and signing.
Run `node scripts/run-runtime-url-tests.mjs` from `admin-panel/` for the production
regression. It builds with placeholders, starts on 3777 with real runtime settings,
and checks Mailpit login/free-access emails, Stripe embed return URLs, sitemap and
metadata. It requires running local Supabase with the 3777 Auth redirect allowlist and
a test-mode Stripe key; it never resets the database.

> **Secrets:** write a generation hint on its own line, never after `NAME=`. The app does not start when `CHECKOUT_BINDING_SECRET`, `LOGINWALL_SECRET`, `APP_ENCRYPTION_KEY` or `CRON_SECRET` begins with `#`.

## Administrator

Set `SELLF_ADMIN_EMAIL` to your address before the first sign-in (recommended): only that address can become the administrator. Without it, the first account with a confirmed address becomes the administrator.

The role is given when that account signs in (link or GitHub) and the shop has no administrator.
A shop that has one is not affected by the variable.
Without the variable, the first confirmed account gets the role only within an hour of confirming its
address. To restore an administrator in a shop that lost the last one, set the variable to your address,
restart and sign in. Capital letters and spaces around the address
do not matter. Write one address without quotes: the server refuses to start on any other value.
Restart after a change; with Docker Compose, put it in `.env`.

## Installation identity

Sellf marks every Stripe object it creates with `metadata.sellf_instance`, so several
installations can share one Stripe account. Normally leave both variables unset: the
identifier comes from the database and survives restarts and upgrades.

| Variable | When to set it |
|----------|----------------|
| `SELLF_INSTANCE_ID` | A copy restored from a database dump (release rehearsal, local copy of production) that can reach the same Stripe account. Set a unique value (8 to 64 characters: letters, digits, `_`, `-`, e.g. `rehearsal-2026-11-15`) **before the first start**. Never set it on the original. |
| `SELLF_INSTANCE_ALIASES` | A moved installation whose identifier changed. Comma-separated previous markers (`sellf_instance` seen in Stripe), previous `SELLF_INSTANCE_ID` values or database ids it still owns. Never set it on a rehearsal copy. |

A malformed value stops payments with an error. Details and both migration cases:
[One Stripe account for several installations](/webhooks/#one-stripe-account-for-several-installations).

When a signed-in buyer starts a new checkout that needs a Stripe customer, Sellf
checks the saved customer in the configured Stripe account or sandbox. If Stripe
reports the customer is missing or deleted, or the customer carries another
installation's marker or another buyer's ID, Sellf creates a replacement for this
installation and saves it for future checkouts. Existing subscriptions and
payments keep their original Stripe references. If you change `SELLF_INSTANCE_ID`,
put the previous marker in `SELLF_INSTANCE_ALIASES`; otherwise customers created
under the old marker are replaced at their next checkout.

## Stripe restricted key permissions

Use a restricted key (`rk_live_…`, `rk_test_…`) with exactly these permissions. The
setup wizard (Settings → Payments → Configure Stripe) shows the same list. Write
includes Read in Stripe. Without a required permission, the feature in the last
column fails; without a recommended one, Sellf works and you do that step by hand.
The names below are the row labels in the Stripe Dashboard. Some category headers carry the
same name as a row inside them (for example Checkout Sessions, Webhook Endpoints); clicking a
category header sets every permission in that category, so set the individual row instead.

<!-- stripe-key-permissions:start (generated from admin-panel/src/lib/stripe/key-permissions.ts) -->
| Stripe Dashboard resource | Access | API permission | Level | Used for |
| --- | --- | --- | --- | --- |
| Charges | Write | `charge_write` | Required | Payments and refunds (Stripe checks refunds against the Charges permission) |
| Customers | Write | `customer_write` | Required | Buyer records, buyer address and EU VAT ID for taxes |
| Checkout Sessions | Write | `checkout_session_write` | Required | Checkout, cart changes and closing abandoned payments |
| Payment Intents | Write | `payment_intent_write` | Required | Payment status and buyer details saved on the payment |
| Subscriptions | Write | `subscription_write` | Required | Subscriptions: start, cancel, resume, and cancel after a refund |
| Invoices | Write | `invoice_write` | Required | Subscription renewals, payments waiting for confirmation and closing an unpaid first invoice |
| Payment Disputes | Read | `dispute_read` | Required | Payment disputes (chargebacks) |
| Products | Write | `product_write` | Required | Stripe products for subscriptions |
| Prices | Write | `price_write` | Required | Subscription prices and price changes |
| Tax Rates | Write | `tax_rate_write` | Required | VAT rates at checkout |
| Payment Method Configurations | Read | `payment_method_configurations_read` | Required | Choosing payment methods in Settings → Payments |
| Webhook Endpoints, Event Destinations | Write | `webhook_write` | Recommended | Automatic webhook setup (without it, add the webhook in Stripe yourself) |
| Tax Settings, Registrations | Read | `tax_settings_read` | Recommended | Stripe Tax status in Settings, and the seller country when a buyer enters a VAT number (read only) |
<!-- stripe-key-permissions:end -->

Sellf checks Read access automatically: it reads each resource once (a one-item list,
nothing is created) and names any permission the key lacks. Stripe can only prove Write
access by creating objects, so you confirm Write yourself: tick each Write permission you
set in the list under the key. Sellf treats a restricted key as verified only when every
Read check passed and every required Write permission is ticked; otherwise it says "Read
access confirmed. Tick that these are set to Write" and names them. If Stripe rejects the
key itself (invalid, revoked or expired), the result says so once: create a new key.
Refunds use the Charges permission
([Stripe permissions reference](https://docs.stripe.com/keys/permissions-reference)).

**After upgrading to 2026.12.2:** if you use a restricted key, Settings → Payments shows
"Check your Stripe key permissions" until the key is checked against this list. Earlier
versions asked for fewer permissions, so a key created then usually lacks Subscriptions,
Invoices, Payment Disputes, Products, Prices, Tax Rates and Payment Method Configurations, and
Payment Intents may be Read instead of Write. Tick the Write permissions the key has and
click **Check permissions again**: Sellf runs the same check as the wizard (Read checked,
Write as you ticked it) and names what is missing. Add it to the key in the Stripe Dashboard
and check again. The warning disappears only when Read passes and every required Write
permission is ticked. Sellf checks only when you click, never when you open the
page. If Stripe does not answer (rate limit, network), the result says "Could not check —
try again" and nothing changes. Secret keys (`sk_…`) have every permission and get no
warning. Whenever a later version changes this list, the warning returns for keys checked
against the old one.

**After upgrading to 2026.12.8:** change **Invoices** from Read to Write in the restricted
key, then tick the Write permissions and click **Check permissions again**. Without it, an
open first invoice can stop a buyer from trying a failed subscription payment again.

## Stripe key from the environment

With `STRIPE_SECRET_KEY`, Settings → Payments shows the same state as with a saved key:

- **Webhook**: registered from Settings, or found in Stripe by the shop's address when you added it
  yourself (the endpoint is enabled and `STRIPE_WEBHOOK_SECRET` is set). "Webhook status unknown"
  means Stripe did not answer the check.
- **Another key in `STRIPE_SECRET_KEY`**: a webhook signing secret saved in Sellf belongs to the key it was
  registered with. A new key of the same account that can read the webhook endpoint keeps it.
  Otherwise Sellf uses `STRIPE_WEBHOOK_SECRET` and shows the webhook as not registered: click
  **Create Webhook**, or set the variable to the secret of an endpoint you added in Stripe.
- **Restricted key (`rk_`)**: the permission warning appears until you click **Check permissions again**
  for the current key.

## Changing the Stripe key

Saving a new key in the wizard (Settings → Payments → Configure Stripe) replaces the key of that
mode (test or live) in one step: there is no moment without an active key, and the change is
recorded in the audit log.

- **Same Stripe account** (a new or rotated key of the account you already use): the webhook
  registered from Settings stays. Its signing secret is kept, so webhooks keep passing
  verification and paid orders keep unlocking access. The wizard's last step says "Webhook kept".
- **Another Stripe account**: the old account's webhook does not apply to the new one, so the key
  starts without it and the wizard says "Set up the webhook on the new Stripe account". Click
  **Create Webhook** in Settings → Stripe Configuration (needs the Webhook Endpoints permission),
  or add the endpoint in the Stripe Dashboard and set `STRIPE_WEBHOOK_SECRET`. Until then paid
  orders do not unlock access.

Each mode keeps its own webhook secret: Sellf verifies webhooks with the secret of the mode it
runs in, so saving a key for the other mode does not affect them.

Sellf runs in the mode of `STRIPE_SECRET_KEY` (`sk_test_`/`rk_test_` = test, `sk_live_`/`rk_live_` =
live); without that variable, a production build runs live and a development build runs test. A saved
key always belongs to the mode of its own prefix. Updating from 2026.12.1 moves a webhook registered
for an env key to that key's mode, so a test key on a production build keeps verifying webhooks.

- **"Set up the webhook" for the same account**: a webhook registered before Sellf stored the account
  ID is recognised only when the new key can read it in Stripe. A key without the Webhook Endpoints
  permission cannot, so the wizard asks for setup even on the same account. Click **Create Webhook**
  once; nothing else breaks.
- **A saved key that cannot be decrypted** (`APP_ENCRYPTION_KEY` changed or the row is damaged):
  Settings → Payments shows "The saved Stripe key cannot be decrypted" and the server log shows
  `STRIPE_DB_KEY_UNREADABLE`. Sellf then uses `STRIPE_SECRET_KEY` if it is set. Enter the key again in
  the wizard. A webhook secret that cannot be decrypted is not kept: the wizard asks you to set up the
  webhook.
- **Two saves at the same moment** (two tabs or two admins): one wins, the other says so and changes
  nothing. Check which key is active and save again if needed.

## Internal address for the MCP endpoint

`/api/mcp` forwards each tool call to the same server at `/api/v1`, by default
`http://127.0.0.1:$PORT` (`PORT` defaults to `3000`). Set `SELLF_INTERNAL_URL` only
when the app does not listen on IPv4 loopback (for example `HOSTNAME=::1` or a sidecar
setup), e.g. `SELLF_INTERNAL_URL=http://[::1]:3000`. Never point it at another host:
requests carry the caller's API key.

## Maintenance mode

Both variables belong to the server source of [maintenance mode](/maintenance/), which works
without the database. Normally leave them unset: the update in **Settings → System** manages the
file itself.

| Variable | When to set it |
|----------|----------------|
| `SELLF_MAINTENANCE` | Docker and other deployments without a file you can reach: `true` (also `1`, `on`, `yes`) pauses the shop until you remove it and restart the app. |
| `SELLF_MAINTENANCE_FILE` | The maintenance file should live somewhere other than `MAINTENANCE` next to `.env.local`. Absolute, or relative to the installation directory (the one with `.env.local`). Put it in `.env.local`; an environment variable of the process wins over `.env.local`. |

The app and the update script use the same file: the update started from the panel receives the
path the running app uses and passes it on to the version it starts. A changed value takes effect
after the app restarts with a fresh environment (for example a Stackpilot update or restart); an
update from the panel keeps the path the app was running with.

## Product materials

What a buyer gets on the product page after purchase is set in the product form under
**What the buyer gets → Content Items**. Only people with access to the product receive it.

| Type | What the buyer sees | Fields |
|------|---------------------|--------|
| Video Embed | A player | Video URL from a supported platform |
| Download Link | A **Download** button | HTTPS URL from a trusted storage provider |
| External link | A button that opens the page in a new tab, for example a meeting, a community group or shared notes | Any HTTPS URL up to 2,048 characters; button label up to 60 characters (default **Open link**) |
| Text (Markdown) | Formatted text: headings, lists, tables, links. Raw HTML is not rendered | Markdown up to 20,000 characters |

Long lines in code blocks wrap on screen. **Copy code** preserves the original line breaks. If a table is wider than the page, swipe sideways or focus the table with Tab and use the arrow keys. Task lists are read-only.

The product form previews the text as the buyer will see it. Through the API and MCP the same
items are written to `content_config.content_items` with `type` `external_link`
(`config.url`, `config.button_label`) or `markdown_text` (`config.markdown`).
After a change of type, saving removes the other types' settings. The API answers 400 to a `config`
key that belongs to another type; keys that no type uses are stored as sent.

## Shop name and logo

Set them in **Settings → Store**. Save the name with **Save Settings**. The logo sits under it: PNG, JPG or WebP up to 1 MB. Sellf fits it into a 256 × 256 square keeping its proportions; a transparent logo that is mostly white gets a dark background and one with dark parts a white one, so it reads in mails and in the panel; other logos stay transparent. Choosing a file or removing it is saved at once and recorded in the audit log. Without a logo the first letter or digit of the shop name is shown, or a bag icon if there is none.

The logo appears in the customer and seller panel and in the mails sent from the five supplied Supabase Auth templates (`/auth-email-logo.png`), no license needed. The file is kept in the database, so it survives updates and is part of the database backup. The sign-in and confirmation [mail templates](/email-setup/#customise-the-appearance-safely) show the shop name too.

## Price display

Prices follow the selected page language in the storefront, checkout and admin panel.
For example, PLN 49 appears as `49,00 zł` on Polish pages and `PLN 49.00` on English
pages. This also applies to sale prices, previous prices, subscriptions, discounts
and Pay What You Want presets. Currency formatting does not convert amounts.
Embedded checkout buttons use the host page's HTML `lang` attribute, falling back
to the browser language when it is missing.

## Product discovery

Submit `/sitemap.xml` for your installation to search engines. It links to chunks
of up to 1,000 products. Only active, listed products whose availability window
is currently open are included. Unlisted products remain accessible by direct link.
English URLs use `/p/slug`; Polish URLs use `/pl/p/slug`, with language alternates.
The sitemap uses each product's last modification date.
Your `/robots.txt` lists the same sitemap, using your shop address.

Visitors without access see the existing purchase view directly on a listed
product's `/p/slug` page. Buyers still see their content. Links containing `email`,
`coupon`, or `oto` retain the checkout redirect and its context. Checkout URLs
remain excluded from indexing.

Product pages provide canonical URLs and schema.org Product data. Fixed-price
Offers use the displayed price, including active sales and recurring subscription
prices. Customer-chosen pricing has Product data without a fixed-price Offer.
No personalized coupons or buyer content are included in structured data.

## Demo authentication

With `DEMO_MODE=true`, Sellf declines magic-link requests (including free-product
and post-checkout links) and auth callbacks on the server. Subscription webhooks
can use existing accounts but cannot create accounts. Password login remains
available. Login and checkout forms explain the demo restriction in English and Polish.

Sellf has no password reset, password/email change, or password sign-up endpoint.
Supabase Auth is a separate service: its direct API must be configured separately
for a shared demo installation. Disable sign-up and configure account-change
restrictions there before making a shared demo available.

`DEMO_MODE` restricts the panel, not the database. On a demo database, apply
`scripts/demo-reset-function.sql` and run the reset (`scripts/demo-reset.sh`): from the
first reset the database also refuses the demo administrator's changes sent to it
directly, while reading, checkout and free products keep working. Apply the file again
after every update of the demo.

## Passwords and address changes

Buyers sign in with a link. A password works only when an administrator sets it, in the Supabase dashboard or through the Auth admin API; a signed-in account cannot set or change its own. When an address is confirmed for the first time, a password set before that moment is removed, and so is a sign-in of an external provider (for example GitHub) whose address the provider did not confirm. When the address of an account changes, its earlier sessions, password and linked sign-ins (for example GitHub) end and the owner signs in with a new link. If you change the address of an account that uses a password, set the password again afterwards, in a separate step: a single Auth admin API request that changes both the address and the password leaves the account without a password.

## Temporary connection failures

A temporary network failure or rate-limit response during the browser session check does not sign the buyer or administrator out. Invalid sessions and deleted accounts still require signing in again.

## Sales goal

The dashboard keeps the goal in the currency in which you saved it. Changing the display currency leaves that goal unchanged. If saving fails, the dashboard shows an error.

## Test payments

Revenue, goals, charts, the funnel and payment summaries exclude known Stripe test payments and their refunds by default. If your shop has any, open **⋯** next to the product filter and select **Include test payments**. The dashboard URL remembers the choice. The payment list and details show a **Test** label. Orders of unknown mode still count.

## Abandoned checkout funnel

The admin dashboard shows recorded payment attempts for the last 7, 30 or 90 days,
with a per-product breakdown. The dashboard product filter applies. The period uses
record creation time; counts reflect current statuses. `abandoned` means marked
abandoned after session expiration or closure. `pending` stays separate, including
records past their expiry time. Paid includes completed, refunded, partially refunded
and disputed payments; paid share divides these by payments started.

**Didn’t click “Pay”** counts pending or abandoned orders opened without submitting the shop form. These are excluded from starts, pending, abandoned and the paid share denominator. Embedded forms and orders before 2026.12.6 still count from opening because the marker is unavailable. The list and details show **Unknown customer** when the guest email is missing.

These are payment records, not unique buyers or a complete visit/session funnel.
Repeated attempts, additional order rows and subscription payments may be included;
missing records cannot be counted. Guest emails can be unknown. This view sends no
reminders, adds no tracking and requires no new configuration.

The table shows up to 100 products with the most recorded attempts; totals include all products. Aggregation runs in the database in one request.

## Affiliate commission worker

After enabling affiliates, schedule the durable worker every minute. Set `SELLF_URL`
to the public application origin and supply the server's `CRON_SECRET` securely to
the scheduler environment (do not put a real secret in a shared crontab example).

```cron
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$SELLF_URL/api/cron?job=affiliate-sync" > /dev/null
```

This is a separate job from `webhook-deliveries-retry`; configure both if you use
both features. The worker processes paid coupon orders, paid orders of products with a
co-creator, and later refunds; it does not send bank transfers. Interrupted leases are recovered by later runs.

In **Dashboard → Affiliates → Commission processing**, pending work overdue by more than
15 minutes triggers a warning. Check the scheduler and its HTTP results first.
Failed orders show a remedy and a **Retry** action: resolve the Stripe configuration,
session lookup or missing net/tax snapshot, enter what was fixed, then retry. Each
retry records the session administrator and reason. Refresh after a conflict, since
the order may have changed. Technical references are inside **Technical details**.
A retry queues work; it does not run tax capture or settle a payout.

Products with unlimited refunds create permanently held commissions: these cannot
be paid out, even through manual adjustments. Set a finite refund period before
future sales if commissions should become payable; existing snapshots retain the
original policy. Test-mode commissions are visible but excluded from real payouts.

When Sellf charges a buyer in their own currency (the price converted from your shop currency), the commission is
counted in your shop currency from the line net converted at the rate saved with the order, so a partner keeps one
balance and one payout threshold. Example: a sale in EUR with a 20 zł commission rule gives a 20 zł commission in the
partner's PLN balance; a 30% rule gives 30% of the net in złoty.

**Co-creator share.** In **Product → Sales and settlement → Co-creator share** you give one person (by the e-mail
of their account) a percentage or fixed amount of every purchase of a one-time product, with or without a coupon.
It adds up with the partner commission, also when it is the same person, and applies only to purchases made after
saving. Publish the **creator terms** in **Dashboard → Affiliate program → Creator terms**: the person accepts them on
**Partner earnings**, and only then do payouts include their co-creator shares (until then they show as held). Someone who
is both a partner and a co-creator accepts both terms. The partner program switch controls partner sign-ups and coupon
commissions only; co-creator shares need the program settings (hold days, thresholds) but not the switch. With the
switch off, debt from partner commissions that were already paid out (for example after a refund) is still deducted.
A co-creator who applies to the partner program waits for your approval like any other applicant; their co-creator
shares keep accruing meanwhile, and payouts resume once you approve.

For StackPilot installations and upgrades, add this schedule explicitly to your
host or external scheduler and verify a successful call after restarting Sellf.
Deploying the app alone does not install the affiliate scheduler.

## Maintenance mode

Before an update or shop maintenance, enable a break from the panel or a server file. See [sources, paused operations and ending the break](/maintenance/).

## Coupon and co-creator form validation

Coupon forms show errors beside the fields and scroll to and focus the first error on save. An empty usage limit means unlimited; a supplied limit must be a whole number from 1 to 10,000,000 globally or 1 to 10,000 per buyer. Zero stays visible and must be corrected or cleared. Names allow up to 200 characters; long names are shortened in the list, with the full name available on hover. Email restrictions accept valid addresses only; an invalid address is explained before adding it to the list. A saved invalid address is marked on its chip as well; remove it to clear the error and save.

Co-creator fields validate email and share separately. Percentage shares must be 0.01–100% with at most two decimal places. Fixed shares must be positive, use the currency’s precision and stay within the maximum shown next to the invalid field. Invalid fields prevent saving; account-status errors appear only after the server responds.

## Refund right of an order

An order keeps the product's refund setting (refundable or not, and the refund period) from the moment it was placed. Changing the product later applies only to new purchases: buyers keep the right they bought with, and turning refunds on does not open refunds for earlier orders. Orders placed before 2026.12.0 have no saved setting and follow the current product setting.

## Access after refunds

Refunds remove only the refunded order's period. Administrator grants and manual extensions (including unlimited access) remain, also after repeated refund notifications. Independent purchases, free access and placement access from other unpaid transfers keep their own valid periods. Cancelling a placement-access transfer removes its period even after a later purchase; refunding a subscription invoice keeps separately purchased periods. See [access from several purchases](/custom-checkout/#access-from-several-purchases), including how orders, grants and deadlines saved before 2026.12.2 are counted.

## Request limits of public pages

Limits per minute that an ordinary buyer does not reach:

- **Return page after payment:** 120 entries per address. Past that the page shows “processing” and keeps refreshing. An address that is not a Stripe session or payment id shows “invalid session”.
- **Filtered storefront** (`/` and `/store` with search, category, price or format): 60 views per address, then the unfiltered shop.
- **Page of a purchased product:** 60 views per buyer with the content in the page; after that the browser fetches the content itself.
- **Sitemap index:** read once a minute, so a new product appears there within a minute.

## E-mail addresses and mail limits

Disposable e-mail domains are refused with a list that ships with each release, so no request goes to an outside service.
`DISPOSABLE_EMAIL_FILTER_ENABLED=false` turns the check off; `DISPOSABLE_EMAIL_WHITELIST` and `DISPOSABLE_EMAIL_BLACKLIST`
take comma-separated domains. `DISPOSABLE_EMAIL_CACHE_TTL` is no longer read and can be removed.

Sign-in mails are limited to 5 a day per mailbox and network and 20 a day per mailbox. Provider alias domains count as one
mailbox, and the daily total ignores a `+tag`. Mails about bank transfer orders and participants have their own total of 20 a day.
A free product request is always accepted; the 20 products asked for most recently wait for the sign-in link.

## Demo mode and Stripe keys

With `DEMO_MODE=true` the panel checks no Stripe key and refreshes no payment method list from Stripe: the demo admin login is public. In a shop, the connection test and the permission check of the key wizard run at most 20 times in 10 minutes for each administrator.

## Your Sellf license

Paid features are unlocked only by a license signed by the Sellf publisher. Sellf verifies it with the publisher's public keys, which ship with each release and are refreshed from `sellf.techskills.academy`, so your license keeps working while that address cannot be reached.

From 2026.12.6 Sellf also checks its own license against the issuer's revocation list, in the background and at most once an hour. It sends only the first 4 characters of a hash of the license order. A revoked license (for example after a refund) stops unlocking paid features and **Settings → License** says so; a valid key in `SELLF_LICENSE_KEY` still works. When the issuer cannot be reached, the last known result stays, and a license never checked keeps working.

## Partner program: own purchases and codes

A partner earns no commission on a purchase made with their own address, also when it is typed differently: capital letters, a `+something` part, and for Gmail also dots. A partner code cannot start with `creator-`; those codes are created for co-creators. A co-creator accepts the creator terms only with a confirmed e-mail address.
