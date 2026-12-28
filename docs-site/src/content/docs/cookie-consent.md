---
title: "Cookie Consent & Tracking Setup"
description: "Sellf ships with a built-in cookie consent system powered by vanilla-cookieconsent v3 (orestbida). It gates Google Tag Manager and Meta Pixel (incl…"
---

Sellf ships with a built-in cookie consent system powered by [vanilla-cookieconsent v3](https://github.com/orestbida/cookieconsent) (orestbida). It gates Google Tag Manager and Meta Pixel (incl. Conversions API) behind opt-in consent and wires Google Consent Mode V2. Umami Analytics runs cookieless and is **not** gated — see below. All settings live in the admin panel; no env vars required.

> **Compliance is configuration, not just code.** GDPR/CCPA regulate behaviour, not which library you use. cookieconsent is a tool — the regulatory posture below depends on you keeping the defaults Sellf ships with.
>
> 1. **Default ALL OFF.** Categories `analytics` and `marketing` are opt-in (`mode: 'opt-in'`, only `necessary` is `enabled:true readOnly:true`). No tracking script may fire before the visitor explicitly accepts.
> 2. **Every tracking script tagged.** GTM + Meta Pixel render as `type="text/plain" data-category=... data-service=...`. cookieconsent rewrites them to executable scripts only on opt-in. Any future tracking script you add MUST follow this convention or it will run unconditionally and break compliance.
> 3. **Informed copy.** The banner names each provider that is actually configured and its storage horizon (e.g. "Google Tag Manager — up to 24 months", "Meta Pixel — ~7 days"). Generic copy ("we use cookies") does **not** satisfy the GDPR Art. 7 "freely given, specific and informed" standard.
> 4. **Re-consent.** The marketing footer (`LandingFooter`) carries a "Cookie preferences" button (`data-cc="show-preferencesModal"`) so visitors can withdraw consent as easily as they gave it (GDPR Art. 7(3)). Add the same button to any other globally visible chrome you ship.
> 5. **Cookie policy in `/privacy`.** `/privacy` and `/terms` redirect to the document addresses saved in the shop settings (fallback: `PRIVACY_POLICY_URL` / `TERMS_OF_SERVICE_URL`); Sellf can also generate both documents. Check that your privacy policy lists the cookies (name, host, lifetime, purpose) — the banner alone is not enough.

**Umami exception.** Umami runs in cookieless mode (no client cookies, anonymous visitor hashing). Under ePrivacy Art. 5(3) + GDPR recital 30, purely anonymous analytics that store nothing on the device are exempt from consent. Sellf therefore loads the Umami script unconditionally and it is **not** listed in the consent banner.

**Pages without tracking.** The panel and the order pages (`/order/…`, whose address opens the order) load no Umami, GTM or Meta Pixel.

**The address analytics receive.** Umami, server-side conversions (Meta, GTM Server-Side) and the tracking log get the page address with `utm_*` and ad click parameters only (`gclid`, `gbraid`, `wbraid`, `fbclid`, `ttclid`, `twclid`, `li_fat_id`, `msclkid`). Order references, e-mails and names stay in the shop, so UTM funnels work as before. GTM and Meta Pixel in the browser read the address themselves.

**Buyer details after payment.** The page after payment adds the buyer's e-mail and name to the offer or thank-you address for the signed-in buyer and in the browser that placed the order. Orders without that mark (embed checkout on your page, older orders) get them on the first return, within 60 minutes of payment.

**Purchase events.** A browser `Purchase` takes its amount, currency and product from the stored order and is sent once per order. Server-side conversions use the same event id, so Meta counts them once. The tracking log keeps 90 days. The payment page sends it only from the buyer's browser: a signed-in buyer, the device that placed the order, or the first return from payment before the sign-in link was mailed.

## Table of Contents

- [Currency choice cookie](#currency-choice-cookie)
- [Who asks for consent](#who-asks-for-consent)
- [Architecture Overview](#architecture-overview)
- [Quick Setup](#quick-setup)
- [Detailed Configuration](#detailed-configuration)
  - [1. Enable Consent Banner](#1-enable-consent-banner)
  - [2. Meta Pixel & Conversions API](#2-meta-pixel--conversions-api)
  - [3. Google Tag Manager](#3-google-tag-manager)
  - [4. Umami Analytics](#4-umami-analytics)
  - [5. Conversion tracking mode](#5-conversion-tracking-mode)
  - [6. Consent Logging (Sellf banner only)](#6-consent-logging-sellf-banner-only)
- [How It Works](#how-it-works)
  - [Consent Flow](#consent-flow)
  - [Script Injection](#script-injection)
  - [Google Consent Mode V2](#google-consent-mode-v2)
  - [Server-Side Conversions (CAPI)](#server-side-conversions-capi)
  - [Event Tracking](#event-tracking)
- [Database Schema](#database-schema)
- [Common Scenarios](#common-scenarios)
- [Verification & Debugging](#verification--debugging)
- [Key Files](#key-files)

---

## Currency choice cookie

When [foreign sales](/foreign-sales/) are on and the buyer picks a currency on a product page, the shop stores that choice in `sellf_currency`: the bare currency code (for example `EUR`), `SameSite=Lax`, 180 days. It is written only after the click, never from the detected country, holds no identifier and serves only the choice the buyer made. Add it to the cookie list in your privacy policy.

## Who asks for consent

`/dashboard/integrations` → **Consents** → *Who asks your buyers for cookie consent*. Pick one, so that a buyer is never asked twice.

| Mode | Who asks | Plan |
|------|----------|------|
| **Sellf banner** (default, `consent_provider = sellf`) | The built-in cookieconsent banner described on this page | all |
| **Banner from your site** (`consent_provider = external`) | Your own consent system; the shop only reads its decision | Pro |

If the Pro license lapses, a running "Banner from your site" keeps working; its settings cannot be changed, and you can always go back to the Sellf banner.

### Setting up the banner from your site

1. Select **Banner from your site** and your consent system (or **Detect automatically**).
2. Paste the code your consent system gave you. Only `<script>` elements are accepted: addresses must be `https://`, at most 5 scripts and 8 KB of inline code, `async` is forced on external scripts, and inline code must not contain `</script>`. Because of `async`, inline code can run before the library is loaded: if your system gives you a library and a separate start script (for example vanilla-cookieconsent from a CDN, `CookieConsent.run(…)`), make that script wait until `window.CookieConsent` exists; otherwise the banner does not appear. For **TrackStack** paste the `visitor-prefs-config` JSON block instead; Sellf serves `visitor-prefs.js` itself.
   - Saving checks the block with TrackStack's own rules and names the field TrackStack would refuse.
   - `cookie.domain` must be the shop's domain or a parent of it (shop `sklep.example.com`: `example.com` or `sklep.example.com`); otherwise the browser drops the cookie and the banner comes back on every page.
   - Server-side GTM is used only from your `sgtmOrigins`. Sellf has no default server: without `sgtmOrigins` GA4 goes straight to Google.
   - With `umami.websiteId`, give `umami.src` too.
   - Your `sgtmOrigins`, the `umami.src` server and the allowed addresses count together toward the limit of 10 addresses.
3. Fill in the names your system needs (table below) and **Save**.
4. **Check live** opens a shop page in a hidden frame of your browser and shows which system it found, your decision as the shop reads it, and addresses the browser blocked. Decide in your banner on your website first. With TrackStack the frame gets your configuration without tools, so no GTM or Pixel loads there. **Allow** adds a blocked address; save again to apply it (within 5 minutes).

In this mode the footer link is called "Cookie settings" (Polish: „Ustawienia cookies”), so your banner can refer to it by that name. With the Sellf banner it stays "Cookie preferences".

| System | How the shop reads it | What you enter | Footer "Cookie settings" opens it | Server can read its cookie |
|--------|----------------------|----------------|-----------|------------|
| TrackStack | visitor-prefs | configuration block | yes | yes |
| vanilla-cookieconsent | its API | cookie name if not `cc_cookie` | yes | yes |
| Cookiebot | `window.Cookiebot` (statistics, marketing) | nothing | yes | yes |
| CookieYes | its API | nothing | no | no |
| OneTrust | active groups | group ids if not `C0002` / `C0004` | yes | yes |
| Didomi | its API | vendor ids | yes | no |
| Klaro | consent manager | service names, cookie name | yes | yes |
| IAB TCF | `__tcfapi` (marketing: purposes 1, 3, 4; analytics: 1, 8) | nothing | no | no |
| Google Consent Mode | `google_tag_data` / `dataLayer` | nothing | no | no |
| Own cookie | your cookie | cookie name, text that means consent | no | yes |

No decision, or a system that does not answer within 3 seconds, counts as **no consent**. A later decision still takes effect, as long as your consent system appeared on the page within 10 seconds; one that loads later is not seen on that page.

Where the server can read the consent cookie, the cookie wins over what the browser sends with the order. For the other systems the browser's declaration is stored (a buyer can only misstate their own consent). A cookie is readable only when your banner sets it on a domain that covers the shop.

### What changes in the shop

- The Sellf banner, its cookie, the "Require Consent" setting and consent logging (`consent_logs`) are switched off.
- Sellf sends no Google Consent Mode defaults; your consent system does that.
- GTM loads after analytics consent, Meta Pixel after marketing consent. With TrackStack, TrackStack loads them.
- Withdrawing consent revokes the Pixel and reloads the page (never on the checkout, the payment status page, `/payment/success` or `/payment/error`).
- The visit source is stored in the browser only according to that consent.
- Your banner code is in `<head>`, ahead of every tracking script Sellf loads (the scripts of the app itself may come before it), only on shop and purchase pages: the storefront (`/`, `/store`, `/about`), product pages (`/p/…`, `/product/…`), sales pages (`/offer/…`), variant choice (`/v/…`), checkout (`/checkout…`), payment status (`/p/…/payment-status`), `/payment/success`, `/payment/error` and the legal pages (`/privacy`, `/polityka-prywatnosci`, `/terms`, `/legal/…`). The admin panel (`/dashboard`, `/admin`), sign-in, the buyer's account (`/my-products`, `/my-purchases`, `/profile` and similar) and sign-in callbacks get no banner code.
- Stripe Embedded Checkout on your own page reads your banner when it creates the payment session. Later changes to consent do not update that session.
- After you switch the consent mode, the embed on your pages follows within about 6 minutes. With your own CDN, let it keep the `Cache-Control` of `/embed/v1/checkout.js` (Cloudflare: Browser Cache TTL "Respect Existing Headers"), otherwise the old script stays for as long as the CDN is set to.
- Umami is unaffected. Server-side conversions stay in Sellf (see below).
- Addresses of your banner scripts, sGTM servers and the Umami server need a plain host name (letters, digits, `-`, `.`); saving refuses others.

### Content Security Policy

Banner scripts run with the request's nonce, and `strict-dynamic` lets them load further scripts; `unsafe-inline` is not enabled. On the pages listed above, the origins of your scripts, the known hosts of the chosen system and the addresses you allowed are added to `connect-src`, `frame-src`, `style-src`, `font-src` and `img-src`. In production the list is cached for 5 minutes. The host lists for Cookiebot and OneTrust are not verified against a published list: use **Check live**.

> **Cookiebot automatic blocking** (`data-blockingmode="auto"`) blocks scripts until consent and may block the Stripe payment form. Use manual blocking mode.

---

## Architecture Overview

```
Admin Panel (/dashboard/integrations)
  │
  ▼
integrations_config table (singleton row, id=1)
  │
  ▼
get_public_integrations_config() RPC (public, safe subset of config)
  │
  ▼
Root Layout (server component) fetches config
  │
  ├─► TrackingProvider (injects scripts + cookieconsent)
  └─► TrackingConfigProvider (React context for event tracking hooks)
```

All configuration is stored in the database and managed through the admin UI at `/dashboard/integrations`. No environment variables are needed for consent or tracking.

---

## Quick Setup

1. Go to `/dashboard/integrations` → **Consents** tab
2. Enable **"Require Consent"** → Save
3. (Optional) Add tracking IDs in **Analytics** or **Marketing** tabs
4. Done — the Sellf banner appears on all shop pages

---

## Detailed Configuration

### 1. Enable Consent Banner

**Admin Panel:** `/dashboard/integrations` → Consents tab

| Setting | Effect |
|---------|--------|
| Require Consent | Shows cookieconsent banner, blocks non-essential scripts until user consents |
| Consent Logging | Logs each user's consent choices to `consent_logs` table (for GDPR auditing) |
| Conversion tracking mode | What happens with server-side Purchase/Lead when the buyer declined (see §5) |

When consent is enabled, tracking scripts are injected with `type="text/plain"` with `data-category` and `data-service` attributes. cookieconsent intercepts these and only converts them to executable JavaScript after the user consents to that specific service.

### 2. Meta Pixel & Conversions API

**Admin Panel:** `/dashboard/integrations` → Marketing tab

| Field | Format | Where to find |
|-------|--------|---------------|
| Pixel ID | 10-20 digit number | Meta Events Manager → Settings |
| CAPI Token | Access token string | Events Manager → Settings → Generate Access Token |
| Test Event Code | `TEST12345` | Events Manager → Test Events (for debugging) |
| Enable CAPI | Checkbox | Enables server-side conversion tracking |

**What gets tracked (client-side, requires consent):**

| User Action | Pixel Event | GTM Event |
|-------------|------------|-----------|
| Views product page | `ViewContent` | `view_item` |
| Clicks "Buy" | `InitiateCheckout` | `begin_checkout` |
| Enters payment info | `AddPaymentInfo` | `add_payment_info` |
| Completes purchase | `Purchase` | `purchase` |
| Signs up / free product | `Lead` | `generate_lead` |

**What gets tracked (server-side via CAPI):**
- `Purchase` and `Lead` events only
- Bypasses adblockers
- Can work without cookie consent (see [Conversion tracking mode](#5-conversion-tracking-mode))
- Deduplication with client-side Pixel via shared `event_id`

### 3. Google Tag Manager

**Admin Panel:** `/dashboard/integrations` → Analytics tab

| Field | Format | Example |
|-------|--------|---------|
| Container ID | `GTM-XXXXXXX` | `GTM-ABC123` |
| Server Container URL | `https://...` (optional) | `https://gtm.yourdomain.com` |

The Server Container URL is for GTM Server-Side Tagging — it proxies tracking requests through your domain, bypassing most adblockers. Requires separate infrastructure (e.g., [Stape.io](https://stape.io/) or self-hosted).

Google Consent Mode V2 is automatically configured:
- Defaults to `denied` for all consent types before cookieconsent loads
- Updates to `granted` when user accepts via cookieconsent callback

### 4. Umami Analytics

**Admin Panel:** `/dashboard/integrations` → Analytics tab

| Field | Format | Default |
|-------|--------|---------|
| Website ID | UUID | — |
| Script URL | HTTPS URL | `https://cloud.umami.is/script.js` |

Umami is a privacy-focused alternative to Google Analytics. Sign up at [umami.is](https://umami.is/).

### 5. Conversion tracking mode

**Admin Panel:** Consents tab → *Conversion tracking mode*. It applies to server-side conversions (CAPI and server-side GTM) in both consent modes.

The Sellf checkout uses the decision in effect when the buyer clicks **Pay**, so rejecting all optional cookies on the payment page records the order without marketing consent.

Server-side Purchase and Lead events use the marketing consent recorded with the order or free signup (card, BLIK, confirmed bank transfer, free product). A buyer who accepted and closed the tab before the thank-you page is therefore still reported, under the same event id (`purchase_<id>`), without double counting.

For a one-time Stripe payment, either the confirmation page or a Stripe webhook can finish the order. Only the first to finish sends the server-side Purchase.

| Mode | Buyer accepted marketing | Buyer did not |
|------|--------------------------|---------------|
| `strict` | sent | not sent |
| `limited` | sent | sent with Limited Data Use |
| `permissive` | sent | sent in full (legitimate interest; your privacy policy must say so) |

### 6. Consent Logging (Sellf banner only)

When enabled, every interaction with the cookieconsent banner is logged via `POST /api/consent`:

```json
{
  "anonymous_id": "uuid",
  "consents": { "google-tag-manager": true, "facebook-pixel": false },
  "consent_version": "1"
}
```

Stored in `consent_logs` table with IP, User-Agent, and timestamp. Rate limited to 30 requests per hour per client address.

---

## How It Works

### Consent Flow

```
User visits site
  → TrackingProvider renders in root layout
  → cookieconsent loads + shows banner (if no sellf_consent_v3 cookie)
  → Scripts injected as type="text/plain" (blocked)

User clicks "Accept All"
  → cookieconsent sets cookie: sellf_consent_v3 = {"categories":["necessary","analytics","marketing"], "services":{"analytics":["gtm"],"marketing":["pixel"]}, ...}
  → cookieconsent converts scripts from text/plain → text/javascript (executes them)
  → cookieconsent callback updates Google Consent Mode: analytics_storage → "granted"
  → POST /api/consent logs the choice (if consent_logging_enabled)

User clicks "Decline" / closes banner
  → Cookie set with all services = false
  → Scripts remain as text/plain (never execute)
  → CAPI still sends Purchase/Lead in `limited` or `permissive` mode
```

### Script Injection

`TrackingProvider` (`src/components/TrackingProvider.tsx`) injects scripts in this order:

1. **Google Consent Mode V2 defaults** (with GTM and the banner on, before everything else)
2. **GTM script** (blocked until consent if the banner is on)
3. **Meta Pixel script** (blocked until consent if the banner is on)
4. **cookieconsent library + banner** (if `cookie_consent_enabled`)

The Umami script loads on its own, outside the consent library.

All IDs are validated before injection to prevent XSS:
- GTM: `/^GTM-[A-Z0-9]{1,10}$/i`
- Pixel: `/^\d{10,20}$/`
- Umami: UUID format
- URLs: Must start with `https://`

### Google Consent Mode V2

When GTM is enabled, the following is set **before** GTM loads:

```javascript
gtag('consent', 'default', {
  'ad_storage': 'denied',
  'ad_user_data': 'denied',
  'ad_personalization': 'denied',
  'analytics_storage': 'denied',
  'wait_for_update': 500
});
```

After user interacts with cookieconsent, the callback updates consent:

```javascript
gtag('consent', 'update', {
  'analytics_storage': analyticsAccepted ? 'granted' : 'denied',
  'ad_storage': marketingAccepted ? 'granted' : 'denied',
  'ad_user_data': marketingAccepted ? 'granted' : 'denied',
  'ad_personalization': marketingAccepted ? 'granted' : 'denied',
});
```

### Server-Side Conversions (CAPI)

Facebook Conversions API sends events server-to-server, bypassing adblockers:

```
Client: trackEvent('purchase', data)
  → POST /api/tracking/fb-capi
    → Server checks: fb_capi_enabled? capi_token exists?
    → Server checks: marketing consent, or conversion_tracking_mode limited/permissive?
    → If yes: POST https://graph.facebook.com/v25.0/{pixel_id}/events
```

With consent: sends full data including `_fbc`, `_fbp` cookies for better matching.
Without consent, only `Purchase` and `Lead` can leave: `strict` sends nothing; `limited` and `permissive` send the signed-in buyer's hashed e-mail, IP and browser without `_fbc`/`_fbp`, and `limited` adds Limited Data Use.

### Event Tracking

Client-side tracking (`src/lib/tracking/client.ts`) provides:

```typescript
trackEvent(eventName, data, config)
```

Before sending, it checks the consent of the active consent system:
- `hasFacebookConsent()` → marketing category
- `hasGTMConsent()` → analytics category

Events are pushed to:
1. GTM `dataLayer` (if GTM enabled + consent)
2. `fbq('track', ...)` (if Pixel enabled + consent)
3. `/api/tracking/fb-capi` (if CAPI enabled, consent rules apply server-side)

Deduplication: each event gets a UUID `event_id` shared between Pixel and CAPI.

---

## Database Schema

### integrations_config (singleton, id=1)

| Column | Type | Purpose |
|--------|------|---------|
| `gtm_container_id` | TEXT | GTM Container ID |
| `gtm_server_container_url` | TEXT | GTM Server URL |
| `facebook_pixel_id` | TEXT | Meta Pixel ID |
| `facebook_capi_token_encrypted` / `_iv` / `_tag` | TEXT | Meta CAPI access token, AES-256-GCM encrypted with `APP_ENCRYPTION_KEY` |
| `facebook_capi_token` | TEXT | Legacy plaintext token from older versions; converted to the encrypted columns automatically at server start |
| `facebook_test_event_code` | TEXT | Meta test event code |
| `fb_capi_enabled` | BOOLEAN | Enable server-side conversions |
| `conversion_tracking_mode` | TEXT | `strict`, `limited` or `permissive`: what is sent to Meta without consent |
| `umami_website_id` | TEXT | Umami Website UUID |
| `umami_script_url` | TEXT | Umami script URL |
| `cookie_consent_enabled` | BOOLEAN | Show cookieconsent banner |
| `consent_logging_enabled` | BOOLEAN | Log consent to DB |
| `consent_provider` | TEXT | `sellf` (built-in banner) or `external` (your own consent system) |
| `external_consent` | JSONB | Settings of the external consent system (adapter, banner scripts, mapping); required in `external` mode |
| `sellf_license` | TEXT | License key (unrelated) |

### consent_logs

| Column | Type | Purpose |
|--------|------|---------|
| `id` | UUID | Primary key |
| `user_id` | UUID | Authenticated user (nullable) |
| `anonymous_id` | TEXT | Anonymous visitor ID |
| `ip_address` | TEXT | Visitor IP |
| `user_agent` | TEXT | Browser User-Agent |
| `consents` | JSONB | `{"service-name": true/false}` |
| `consent_version` | TEXT | Config version |
| `created_at` | TIMESTAMPTZ | Timestamp |

---

## Common Scenarios

| Scenario | GTM | GTM Server | Pixel | CAPI | Umami | Consent |
|----------|:---:|:----------:|:-----:|:----:|:-----:|:-------:|
| Meta Pixel only | - | - | Yes | Yes | - | Yes |
| Privacy-focused (no Big Tech) | - | - | - | - | Yes | Yes |
| Full Google ecosystem | Yes | - | Yes | Yes | - | Yes |
| Adblocker resistant | Yes | Yes | Yes | Yes | - | Yes |
| All features | Yes | Yes | Yes | Yes | Yes | Yes |
| No tracking (consent banner only) | - | - | - | - | - | Yes |

---

## Verification & Debugging

### Check the banner appears

Visit your site in an incognito window — the cookieconsent banner should appear at the bottom.

### Check consent cookie

Browser DevTools → Application → Cookies → look for `sellf_consent_v3`:

```json
{"categories":["necessary","analytics","marketing"],"services":{"analytics":["gtm"],"marketing":["pixel"]}, …}
```

### Check scripts are blocked/unblocked

DevTools → Elements → search for `text/plain`:
- **Before consent:** tracking scripts have `type="text/plain"`
- **After consent:** scripts have `type="text/javascript"` (or no type attribute)

### Check Meta Events Manager

Events Manager → Test Events → enter your Test Event Code → trigger events on your site. Events should appear within seconds.

### Check consent logs

```sql
SELECT anonymous_id, consents, created_at
FROM consent_logs
ORDER BY created_at DESC
LIMIT 10;
```

### Debug tracking events

Browser DevTools → Console → filter for `[tracking]` or `[fb-capi]` log messages.

---

## Key Files

| File | Purpose |
|------|---------|
| `src/components/TrackingProvider.tsx` | Script injection + cookieconsent configuration |
| `src/components/IntegrationsForm.tsx` | Admin UI for all integrations settings |
| `src/lib/actions/integrations.ts` | Server actions (get/update config) |
| `src/lib/consent/external/` | Banner from your site: adapters, code parser, CSP sources, live check |
| `src/components/integrations/ConsentModeSettings.tsx` | The consent mode choice in the panel |
| `src/lib/validations/integrations.ts` | Input validation for all tracking IDs/URLs |
| `src/lib/tracking/client.ts` | Client-side event tracking + consent checks |
| `src/lib/tracking/server.ts` | Server-side CAPI tracking |
| `src/app/api/consent/route.ts` | Consent logging endpoint |
| `src/app/api/tracking/fb-capi/route.ts` | Facebook CAPI proxy endpoint |
| `src/app/layout.tsx` | Root layout (fetches config, renders providers) |
| `tests/helpers/consent.ts` | Test helper for bypassing consent banner |

### GTM Server-Side (server container)

Besides the direct Meta Conversions API, Sellf can send the server purchase to your own server-side Tag Manager container, so one container serves GA4 and Meta.

**In Sellf** (`/dashboard/integrations` → Google Tag Manager): enter the *GTM Server Container URL*, switch on *Enable server-to-server event forwarding* and enter your **GA4 Measurement ID** (`G-XXXXXXXXXX`). If the ID format is invalid, the panel shows an example in your selected language. Without the ID nothing is sent and the log shows `gtm_ss_missing_ga4_measurement_id`.

**What the container needs:** the standard GA4 client and a Meta Conversions API tag (for example the Stape *Facebook Conversion API* tag) that fires on events of your GA4 stream (`x-ga-measurement_id` equals your ID) which carry a non-empty `meta_event_id`, and uses it as `event_id`. Keep GA4 forwarding blocked for events with `meta_event_id`, so the purchase is not counted twice in GA4. A container that already forwards the browser Meta events this way (such as the TrackStack standard container) needs no change.

**What Sellf sends:** a `purchase` hit to `<container URL>/g/collect`, the same format the browser's Google tag uses, so the GA4 client claims it. Example (shortened):

```
POST https://gtm.example.com/g/collect?v=2&tid=G-XXXXXXXXXX&cid=sellf.purchase_cs_123&en=purchase
  &ep.meta_event_id=purchase_cs_123&ep.transaction_id=cs_123&epn.value=49.99&cu=PLN&gcs=G111
  &ep.user_data.email_address=<sha256>&_uip=<buyer IP>&pr1=idprod_1~nmCourse~pr49.99~qt1
Cookie: _fbp=…; _fbc=…        User-Agent: <buyer's browser>
```

`meta_event_id` is the same ID the browser Purchase uses. For a one-time payment, Sellf uses `purchase_cs_…` even on a return via PaymentIntent, or `purchase_pi_…` for a payment without a session. For the first subscription payment, the browser and proxy use the invoice ID (`purchase_in_…`). The subscription webhook does not send a separate Meta Purchase. For one-time payments the browser and webhook share the same ID, so Meta counts the purchase once, even when the buyer closed the tab before the thank-you page. With marketing consent (`gcs=G111`) the hashed email, IP, browser and the `_fbp`/`_fbc` cookies are included. A purchase confirmed by a payment webhook or bank transfer has no buyer browser data: Sellf then sends no user agent, and the container reports its own connection IP (Meta matches by hashed email and `_fbp`). Without consent (`gcs=G101`) none of them is sent, and a container that requires ad storage consent (as the standard one does) does not forward the event to Meta.
