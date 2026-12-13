# AGENTS.md — Sellf AI Coding Agent Guide

This file provides comprehensive guidance for AI coding agents (Claude Code, Gemini, etc.) working with the Sellf repository.

Terminy domenowe → [docs/domain-glossary.md](docs/domain-glossary.md); używaj ich w kodzie, UI i rozmowie; nowy termin dopisz tam.

## Project Overview

Sellf is a self-hostable monetization platform built on Next.js, Supabase, and Stripe. It consists of two main components:

1. **Admin Panel** (`admin-panel/`): Next.js 16 dashboard for product/user management and checkout
2. **Database Layer** (`supabase/`): PostgreSQL with Row Level Security (RLS)

Sellers ship a small loader snippet (`/embed/v1/checkout.js`) on their own pages to render the Stripe Embedded Checkout for a Sellf product.

**Technical Stack:**
- **Framework:** Next.js 16 (App Router, Turbopack), React 19
- **Database:** Supabase (PostgreSQL + RLS)
- **Payment:** Stripe SDK v20
- **Runtime:** Bun (use `bun` not `npm`)
- **Language:** TypeScript (strict mode)
- **Styling:** Tailwind CSS v4
- **Internationalization:** next-intl v4 (English/Polish)

The system handles product CRUD, Stripe-backed payments (Embedded Checkout + webhook reconciliation), magic-link authentication, and a tier-based license registry that gates a small set of Pro-only admin features.

## Quick Start

### Local Development Environment

Requires **Docker** running (Supabase uses containers).

#### Start from scratch

```bash
# 1. Start local Supabase (from repo root — where supabase/ directory lives)
npx supabase start

# 2. Reset database (runs all migrations + seed.sql)
npx supabase db reset

# 3. Install deps & start dev server (from admin-panel/)
cd admin-panel
bun install
bun run dev                # http://localhost:3000
```

#### Local service URLs

| Service          | URL                              |
|------------------|----------------------------------|
| Admin Panel      | `http://localhost:3000`          |
| Supabase API     | `http://127.0.0.1:54321`        |
| PostgreSQL       | `127.0.0.1:54322` (user: postgres, pass: postgres) |
| Supabase Studio  | `http://127.0.0.1:54323`        |
| Inbucket (email) | `http://127.0.0.1:54324`        |
| Test Pages       | `http://localhost:3002` (auto-started by Playwright) |

## Build / Lint / Test Commands

### Admin panel (primary app — run from admin-panel/)

```bash
bun run build          # Next.js production build
bun run lint           # ESLint (next/core-web-vitals + next/typescript)
bun run typecheck      # tsc --noEmit
```

### Unit tests (Vitest) — admin-panel/

```bash
bun run test:unit                          # Run all unit tests
bun run test:unit:watch                    # Watch mode
bun run test:unit:coverage                 # With coverage report
bunx vitest run tests/unit/lib/constants.test.ts   # Single unit test file
bunx vitest run -t "test name pattern"     # Single test by name
```

### API integration tests (Vitest, separate config) — admin-panel/

```bash
bun run test:api                           # Requires running dev server on :3777
bun run test:api:watch
bun run test:api:auto                      # Auto-starts dev server, runs suite, cleans up
bunx vitest run --config vitest.config.api.ts tests/api/products.test.ts  # Single file
```

### E2E tests (Playwright) — admin-panel/

```bash
bun run test                               # All Playwright tests
bun run test:ui                            # Playwright UI mode
bun run test:smoke                         # Smoke tests only (2 workers)
bunx playwright test tests/checkout-payment-e2e.spec.ts   # Single spec file
bunx playwright test -g "test name"        # Single test by title
```

Direct-SQL tests resolve the local Docker stack from the configured Supabase API
port through `tests/helpers/database-container.ts`. `SUPABASE_DB_CONTAINER` is the
only container override and must match that API; a missing or mismatched stack
fails before SQL runs. Affiliate database acceptance additionally requires
`AFFILIATE_TEST_ENV` and `SUPABASE_TEST_WORKDIR` pointing to the same disposable
project; its reset helper refuses the shared `sellf` project.

### Real Stripe test-mode E2E — admin-panel/

```bash
admin-panel/scripts/run-stripe-live-e2e.sh  # actual Stripe UI + network webhooks; opt-in
```

Requires Stripe CLI, cloudflared, test-mode Stripe keys, and disposable local
Supabase. Excluded from default Playwright runs. See
`admin-panel/tests/stripe-live/README.md` for prerequisites and recorded timing.

### Combined shortcuts — admin-panel/

```bash
bun run t              # vitest unit + smoke E2E
bun run tt             # vitest unit only
bun run ttt            # API integration + all Playwright E2E
bun run tttt           # supabase db reset + API integration + all Playwright E2E
```

### Test file naming conventions

- `*.test.ts` — Vitest unit/integration tests (in `tests/unit/`, `tests/api/`, `tests/config/`)
- `*.spec.ts` — Playwright E2E tests (in `tests/` root and `tests/smoke/`)

### Test isolation (MANDATORY for every new or touched test)

The full release gate runs ~2,100 tests against ONE shared database, after earlier stages have filled it.
In 2026.12.0 six gate runs in a row (r17–r22) went red on a single test each, mostly tests that read
other tests' data; each red cost a fix package plus a 2–4 h re-run. A reviewer rejects a test that:

- picks "the first active product/user/order" (or any row without `ORDER BY` on its own key) instead of
  creating its own fixture with a unique slug/email and looking it up by that key;
- assumes its row is on page 1 of a list (limit 100, newest first) — query by id or filter by its own key;
- calls the public internet (example.com, public DNS, trycloudflare without the local resolver helper) —
  use the local webhook receiver/tunnel helpers;
- clicks before hydration or relies on fixed sleeps — wait for the app's ready marker / network response;
- leaves global state (settings, flags, rate-limit buckets) changed without restoring it in `afterEach`.

When a gate test goes red because of another test's data, fix the whole class (grep for the same
pattern in other specs), not just the one test.

### Database reset + run all tests (one-liner from admin-panel/)

```bash
bun run tttt       # = cd .. && npx supabase db reset && cd admin-panel && playwright test
```

## Architecture Overview

### Two-Tier Architecture

**1. Admin Panel (Next.js 16 + App Router)**
- TypeScript strict mode
- App Router with internationalization (English/Polish via next-intl)
- Key routes:
  - Public: `/`, `/p/[slug]` (product pages), `/login`, `/terms`, `/privacy`
  - Protected: `/dashboard`, `/my-products`
  - Admin: `/admin/products`, `/admin/users`, `/admin/payments`, `/admin/analytics`
  - Admin sidebar groups (`lib/navigation/admin-nav.ts`): Sales & reports (`/dashboard/payments` with Transactions / Orders / Sessions tabs and `?order=<number>` deep links, `/dashboard/licenses` for issued product licenses), Products, System
- API endpoints: `/api/runtime-config`, `/api/create-embedded-checkout`, `/api/verify-payment`, `/api/webhooks/stripe`, `/api/embed/checkout-session`, `/api/embed/free-access`, `/embed/v1/checkout.js`, `/api/auth/magic-link`
- Public v1 API (API key auth, `PRODUCTS_READ`/`PRODUCTS_WRITE` scopes):
  - `GET /api/v1/products` — cursor pagination, accepts `?search=`, `?status=`, `?sort_by=`, `?embed=categories,tags` (opt-in), `?category=<uuid-or-slug>` and `?tag=<uuid-or-slug>` (CSV, AND-intersection; auto-detect UUID vs slug)
  - `GET/POST /api/v1/products` and `GET/PATCH/DELETE /api/v1/products/:id` accept `categories: string[]` and `tags: string[]` (UUID arrays, max 50; PATCH uses replace semantics; partial junction failures surface as `_warnings` with HTTP 207)
  - `GET/POST /api/v1/tags` and `GET/PATCH/DELETE /api/v1/tags/:id` — full CRUD for tag dictionary; slug regex `^[a-zA-Z0-9_-]+$`

**2. Database (PostgreSQL + Supabase)**
- Core tables: `products`, `user_product_access`, `payment_transactions`, `guest_purchases`, `rate_limits`, `audit_log`
- All tables have RLS policies
- Database functions for access control: `check_user_product_access()`, `batch_check_user_product_access()`, `grant_free_product_access()`
- Triggers: `handle_new_user_registration()` (first user → admin, claim guest purchases)
- Scheduled jobs: Rate limit cleanup (hourly via pg_cron)

### Payment disputes

`payment_disputes` stores service-only entitlement snapshots and the persisted
consumer outcome. `apply_payment_dispute` locks the payment, suspends account grants
without deleting their IDs, and removes unclaimed guest purchases until resolution.
A grant another source still covers (`access_sources_besides_order`, the same count a refund
uses: another paid order, subscription, bundle or independent grant) keeps that source's term and
is recorded as retained (`retainedVersion`), so refunding that source during the dispute suspends
it and a win restores the disputed period; `accessRevoked` is true only when something was suspended.
Every change a dispute makes to a grant (suspension, retention, win) re-records the grant's state in the
other open disputes that still hold it (`disputes_holding_access`, `record_disputed_access_state`), so
disputes of two orders of one product resolve in any order.
A win restores original access dates only while the grant still exists unchanged;
full refunds, manual deletion and ended subscription rights take precedence.
Restored guest purchases carry their original product terms into the normal claim
function; the access trigger applies those dates before capturing its business event.
Licenses whose revocation is still owned by that dispute return after a win; manual/refund decisions take precedence and the signed token and expiry remain unchanged. The signed delivery queue deduplicates each
provider dispute/status. Unmatched events check local product/subscription bindings
through Stripe before requesting redelivery; a confirmed local binding stays
retriable until storage succeeds, while an unrelated product is acknowledged.

### Refund notifications

`payment_refunds` stores each Stripe refund identity and current status;
`payment_refund_events` retains every observed status version until queued.
Service-only RPCs `observe_payment_refund` / `confirm_refund_notification` serialize
observations and retain notification progress. Outgoing `refund.issued` is unique
per refund ID; later transitions use `refund.updated` with `previousStatus` and
`statusVersion`. Webhook queue delivery keys deduplicate endpoint/refund/version.
Partial refunds persist `partially_refunded`; remaining refunds stay available.

### Invoicing

`invoicing_config` holds server-only provider settings and an encrypted API token.
`invoices` has one row per transaction; admin reads use RLS, writes use service role.
`issueInvoiceForTransaction(id)` claims a durable attempt before provider calls,
looks up the stable instance/order `oid`, then issues with `oid_unique`.
Purchase fulfillment runs automatic issuance after its completion webhook; existing
invoice references enrich the event. Bank-transfer placement calls the same function
when integrated. Schedule `invoices-retry` each minute; failed attempts back off up
to five tries and interrupted attempts become eligible after ten minutes. The cron
also synchronizes paid status for transfer invoices. Missing transfer invoices are
recovered only from `invoicing_config.auto_since`, reset when auto is enabled or
the provider account changes; manual mode clears it. Corrections remain manual at
the provider, with an admin marker after full refund/cancellation.

### Event Seat Inventory

Event products use `product_sessions`, `product_price_tiers` and `seat_reservations`.
The service-only `event_availability` RPC is the shared availability calculation;
`public_event_availability` returns public presentation for server route callers.
`place_order` locks the selected session, rechecks tier pricing and hold limits, and
calls the private `_place_order_without_event` within the same transaction. Event
line snapshots retain the session and tier identifiers, title and start time.
`_order_grant_and_record` confirms seats through `confirm_event_order`; late payments
retain fulfillment and record `metadata.oversold` when inventory cannot be reacquired.
Event authoring replaces `sessions` and nested `tiers` atomically through
`mutate_product_with_audit`; omitted lists remain unchanged. Existing IDs preserve
reservations, and referenced entries cannot be deleted. Admin `event_session_admin`
returns availability, counters and paged participant orders; CSV uses `csv-export`.
`my_event_sessions` returns private online links only for confirmed purchased sessions
matching the signed-in buyer or participant with current product access. Event webhook
lines include session and tier labels from immutable order snapshots. Access mail
checks current account or unclaimed guest entitlement; `prepare_event_mail` updates
only optional event metadata used by Auth templates and clears it for later mail.
Transaction status changes release seats on abandonment, cancellation and full refund.
Public session presentation is served by `/api/public/products/[slug]/availability`
with live per-IP limits and seller-origin CORS. Catalogue event pricing is refreshed
outside presentation caches. Participant recording claims use `guest_purchases`
with a transaction reference and null Stripe session; claiming participant access
never assigns the buyer transaction to the participant. Full refunds and cancellation
remove participant recording claims and the access granted from them.
Schedule `/api/cron?job=seat-reservations-expire` every minute with the existing
`CRON_SECRET` bearer credential. Event Stripe sessions and holds share a 30-minute expiry.

### Traditional Bank Transfers

`bank_transfer_config` stores private shop settings; `save_bank_transfer_config` is
admin-only and audits configuration changes without bank details. Buyer profiles
opt in through `bank_transfer_for`; products without a profile cannot use transfers.
The captcha-gated `/api/orders/bank-transfer` shares module and price validation with
online checkout. `bank_transfer_order` serializes unpaid limits per normalized email,
stores transfer instructions and the due date, consumes coupons, and holds event seats
without expiry. `transfer_transaction_id` tracks early grants, including guest claims;
cancellation releases claims and seats while retaining prior or other purchase rights.
Admin actions and API v1 `mark-paid`/`cancel` share `operateTransfer`; API keys require
`payments:write`. Payment completion reuses offline fulfillment and leaves early access
in place. Schedule `/api/cron?job=bank-transfer-overdue` daily, `transfer-reservations` every 5 minutes and
`fulfillment-resume` every minute with `CRON_SECRET`; notifications use stable order delivery keys and saved
notification timestamps. Transfer placement schedules automatic invoice issuance with
Next.js `after`; `invoices-retry` recovers missed placement callbacks and synchronizes
receipt dates from `paid_at`. The settings payment tab and product buyer profile
control availability. Checkout shares buyer state across payment methods.
`/order/[orderId]/transfer?token=...` reads one order through an HMAC link valid for
61 days, with no login and no indexing. Auth access mails carry `transfer_text` via
`prepare_event_mail`; each preparation clears older instructions.

**Unpaid transfer lifecycle** (migration `20261110235905_release_2026_11_0_fulfillment_core.sql`): event transfer orders get a seller-configured timed reservation (`reminder_at`/`release_at`,
`bank_transfer_config.reservation_*`, default 24 h / 48 h); `payment_due_at` stays the due-days term. Cron
`transfer-reservations` (every 5 min) sends `order.payment_reminder` + reminder mail, then
`release_unpaid_transfer(id, now)` cancels with `cancel_reason='payment_window_expired'` (seat, coupon and
placement access return) and sends `order.cancelled` + mail. The buyer's one-time "I have sent the transfer"
(`POST /api/orders/bank-transfer/declare`, signed link only) calls `declare_transfer` (+72 h) and emits
`order.transfer_declared`. An issued invoice (trigger `invoice_holds_transfer`, or `invoice-issued` via
`operateTransfer` / `POST /api/v1/payments/:id/invoice-issued`) sets `invoice_hold_at` and clears the timer:
"invoice issued, awaiting payment", no expiry, only cancellation releases it (`order.invoice_issued`).
A transfer received after cancellation is never auto-completed: the admin accepts it with
`admin_bank_transfer_order(..., p_accept_cancelled => true)` and a reason (order price, coupon re-used even
past its limit, seat re-taken or `oversold`), which emits `order.reopened` then `purchase.completed`.
Every `order.*` payload carries `payUrl` (`buildOrderPayLink`), `reservation`, the lifecycle timestamps and
`customer.locale`. Mails go through `sendOrderNotice` (`transfer_placed | payment_reminder | order_cancelled`,
once per order via `*_mail_sent_at`, failed deliveries retried by the cron); subjects switch on `mail_kind`
in `supabase/config.toml`. **Online payment from the pay link** (`lib/orders/quick-pay.ts`,
`POST /api/orders/[orderId]/pay`): unpaid → Stripe hosted Checkout for the saved amount (`settle`); cancelled →
the same order only if its saved line price is still current, seats remain and the coupon is valid (`reopen`),
otherwise the page links to a new checkout. One open attempt per order (`order_payment_attempts`, 30 min,
idempotency `sellf-quickpay-<attempt>`); an open attempt blocks release. The Stripe webhook routes objects with
`metadata.sellf_payment_attempt` to `handleQuickPayEvent`; completion keeps `payment_provider='bank_transfer'`,
sets `settled_via='stripe'` and the PaymentIntent (refunds reconcile as for card orders). A payment arriving after
an admin mark-paid becomes `duplicate` and is refunded automatically (`sellf-dup-refund-<attempt>`).
`transfer_mail_sent_at` records successful delivery for `fulfillment-resume`. Sellf does not send its own transactional emails: Auth magic
links remain the email channel, and sellers may send messages from `order.placed`.

### Set-price coupons and cart tracking

`set_price` coupons use a currency-matched final unit price for the main line only.
Shared coupon allocation receives line quantity; bumps retain their price. Saved
order lines retain list and discounted totals separately. Zero uses existing free
access. Native checkout emits `add_to_cart` once on entry to payment through the
existing analytics-consent gate; its payload includes quantity and selected bumps.

### Data Flow Patterns

**Purchase Flow (on the admin panel):**
1. Buyer visits `/p/[slug]` → clicks Purchase
2. `/api/create-embedded-checkout` creates a Stripe session
3. Buyer completes payment in Stripe Embedded Checkout
4. Stripe webhook → `/api/webhooks/stripe` records the transaction
5. Guest payments land in `guest_purchases`; authenticated buyers get a row in `user_product_access`
6. Buyer redirected with `session_id` → `/api/verify-payment` confirms access

**On-site checkout cart changes (W219):** `/api/create-payment-intent` (Checkout Session, `ui_mode: 'elements'`) updates the buyer's open session on a quantity / add-on / coupon / amount change instead of creating another one. Invariant: a paid payment always settles, whatever the order of cart change, Stripe update and payment (W219b). `begin_pending_order_update` stores the new cart as the next row of `checkout_cart_versions` (version 1 = the placed cart) and locks the session (a second update within 60 s → HTTP 409 `CHECKOUT_UPDATE_IN_PROGRESS`, the browser retries); `checkout.sessions.update` replaces `line_items` + metadata (also `payment_intent_data.metadata`) incl. `sellf_cart_version`; `finish_pending_order_update` makes the version the saved order only when Stripe's answer carries that version and the cart's subtotal (then the reservation of a dropped coupon is released). Failure, timeout or unclear answer: every version stays, the old session is expired and a new one created as before. The webhook / verify-payment pass `cart_version_param` (from session metadata) to `process_stripe_payment_completion_with_bump`, which applies that version before the amount checks. A new session (old one expired, row `abandoned`) also when Stripe cannot change it: other email/language/return URL, event seats, subscription, payment in progress. Sessions with another installation's marker are never updated nor expired. Coupons are priced into line amounts, never Stripe discounts. @see `admin-panel/src/lib/stripe/checkout-session-update.ts`.

**Embedded Checkout (on a seller's external page):**
1. Seller pastes the `<script src=".../embed/v1/checkout.js" data-...>` snippet
2. Loader fetches `/api/embed/checkout-session` for paid products (anonymous, captcha-gated)
3. Stripe Embedded Checkout renders inline; payment hits the same webhook path
4. Free products go through `/api/embed/free-access` (captcha + magic link)

**Magic Link Authentication:**
1. Browser calls `sendMagicLinkRequest()` → `POST /api/auth/magic-link` with the captcha token. Browsers never call Supabase's OTP endpoint directly.
2. The route calls `requestMagicLink()` (`src/lib/auth/magic-link/request.ts`), which checks an IP-scoped rate limit, verifies the captcha via `verifyCaptchaToken()` (ALTCHA payloads are single-use — see below), validates the email, and builds the redirect URL.
3. `requestMagicLink()` calls `sendTrustedMagicLink()` (same module), which enforces a per-email rate limit and then calls `deliverMagicLink()` (`src/lib/auth/magic-link/deliver.ts`) — the only place in the codebase that calls `auth.signInWithOtp`, using the service-role client. Supabase Auth skips its own captcha check for service-role callers, so every caller of `deliverMagicLink()` must go through captcha verification (`requestMagicLink`) or an already-proven trust signal such as a completed Stripe payment (`sendTrustedMagicLink` called directly).
4. Server-side callers that already trust their own gate (`/api/embed/free-access` uses `requestMagicLink()` since it is still a public, unauthenticated form; the post-checkout `payment-status` page uses `sendTrustedMagicLink()` directly, since access there is already proven by a verified Stripe session) never call `deliverMagicLink()` themselves — an ESLint rule restricts that import to `request.ts`.
5. The email link carries `token_hash` (custom templates), not `{{ .ConfirmationURL }}` — it works from any device without a PKCE cookie. Locally captured by Mailpit; in production sent by the configured SMTP.
6. User clicks the link → `/auth/callback` calls `verifyOtp({ token_hash, type })` → session stored in cookies.
7. Email and OAuth returns share `getLoginReturnPath()`: localized affiliate application and product-access destinations retain their complete query. Other arrivals use the callback's role-based default (admins → `/dashboard`, everyone else → `/my-products`); plain login links omit `redirect_to`. Public return parameters use `resolveSafeRedirectPath()` and navigation uses its resolved path.

Supabase Auth's own captcha setting (`security_captcha_enabled` in the dashboard, or `GOTRUE_SECURITY_CAPTCHA_*` if self-hosting GoTrue) is independent of the above — it only affects direct calls to `/auth/v1`, which this app no longer makes from the browser. Keep it enabled where available as defense in depth; verify with `scripts/verify-auth-captcha.sh`.

A solved ALTCHA payload is consumed exactly once: `verifyCaptchaToken()` records it in `public.captcha_nonces` (keyed by a hash of the payload's signature) and rejects a second use, so the payload can't be replayed for the rest of its validity window.

### PlayerStack lead forms

`GET /api/leads/challenge`, `POST /api/leads/submit`, and
`GET /api/products/[id]/playerstack` implement the email-gate integration through the Sellf adapter (PlayerStack 8baee66+).
Product identifiers accept slugs or UUIDs; seller embed origins apply throughout.
The product editor stores `lead_consent_required` (false by default), wording PL/EN
and its version. For HTTPS instances, the config includes absolute lead endpoint URLs for the
`trustedOrigins` integration (PlayerStack 90b5f28+); explicit integrator endpoints
keep priority. The language-qualified wire version is described in
`docs-site/src/content/docs/playerstack-leads.md`.

`src/lib/leads/server.ts` records pending `lead_submissions`, delivers the shared
magic link, and completes the submission through `/auth/lead` after sign-in.
Confirmation grants free access and emits `lead.captured` through the existing
webhook queue with a stable lead delivery key. Mailing lists and unsubscribe
handling remain in the receiving integration. Tables and the hourly cleanup are
in migration `20261110235907_release_2026_11_0_attribution_mail_analytics.sql`. Dedicated local acceptance
uses `vitest.leads.config.ts` and `playwright.leads.config.ts`; set
`PLAYERSTACK_TEST_DIST` to a built PlayerStack distribution and
`PLAYERSTACK_ADAPTER_REPO` to a read-only repository containing commit `8baee66`. The dedicated fixture
uses the owned local stack on API :55591, app :3893, plugin host :3894, HTTPS receiver :3895 and Mailpit :55594.

## Critical Security Patterns

**SECURITY IS THE TOP PRIORITY.** Every change must consider security implications.

### Database Security

1. **RLS Policies Required**: Every table MUST have Row Level Security policies
2. **Never Trust Client Input**: All database functions validate and sanitize inputs
3. **Use auth.uid()**: Never pass user IDs as parameters; always use `auth.uid()` in functions
4. **Rate Limiting**: All public functions enforce rate limits via `check_rate_limit()`
5. **Parameterized Queries**: Use prepared statements, never string concatenation
6. **Idempotency**: Payment processing uses unique constraints on `session_id` + `stripe_payment_intent_id`

### Magic-Link Delivery Gate

`signInWithOtp` may only be called from `src/lib/auth/magic-link/deliver.ts` (`deliverMagicLink()`) — every other call site is a lint error (`eslint.config.mjs`, `no-restricted-syntax`). `deliverMagicLink()` itself may only be imported from `src/lib/auth/magic-link/request.ts` and its retry worker `retry.ts` (`no-restricted-imports`) — every server call site goes through `requestMagicLink()` (captcha + IP/email rate limits) or `sendTrustedMagicLink()` (per-email rate limit only, for callers that already proved trust another way, e.g. a verified Stripe payment). Browsers request a magic link via `sendMagicLinkRequest()` → `POST /api/auth/magic-link` → `requestMagicLink()`. See "Magic Link Authentication" above.

**Purchase mail retry:** the post-payment login link (`post_checkout`) and the free-license key mail pass `retry` to `sendTrustedMagicLink()`. When the auth mailer refuses (Supabase 429 `over_email_send_rate_limit`, cooldown, transient failure, or our per-email cap) the mail is parked in `auth_mail_retries` (service role only, one row per email + redirect) and `runAuthMailRetries()` delivers it with backoff (5/15/30/60/120 min, 6 attempts) from the in-process worker (production, every minute) or `/api/cron?job=auth-mail-retry`; account mail data (license key) is cleared after each attempt. The API answers `{ ok:false, code, queued:true }` and the payment page tells the buyer the link will arrive automatically. Interactive flows (login, free signup) are not parked. Migration `20261110235907_release_2026_11_0_attribution_mail_analytics.sql`.

### Rate Limiting Layers

Two layers, each responsible for different callers:

- **Application (`src/lib/rate-limiting.ts`, `check_application_rate_limit`)** — the only layer that
  can tell storefront visitors apart. Keys: `user:<id>` for signed-in users, otherwise the client IP
  from `extractTrustedClientIp()` (forwarded headers are trusted only with `TRUSTED_PROXY=true`, which
  production requires). Routes that call database functions for anonymous visitors apply their limits
  here and then call the function with the service client.
- **Database (`check_rate_limit()` inside SECURITY DEFINER functions)** — guards direct PostgREST RPC use:
  - no request JWT (triggers fired by the auth server, cron) or `service_role` → not counted
    (the server already applied the application layer);
  - signed-in user → bucket per `auth.uid()`;
  - anonymous → ONE shared bucket per function. The database only sees the PostgREST connection,
    so `inet_client_addr()` cannot identify visitors; this bucket is a ceiling on direct anonymous
    RPC use, not a per-visitor limit. Never route legitimate anonymous traffic through it — call the
    function server-side instead.
  - `identifier_param` → bucket per caller-supplied key (include the caller in the key, e.g.
    `verify_coupon` uses code + user id or e-mail).

When modifying rate limiting, keep each caller in exactly one of these buckets.

### Injection Prevention

Prevent ALL injection attack vectors:
- SQL Injection: Use Supabase client with parameterized queries
- XSS: Sanitize all user inputs and outputs
- Command Injection: Never execute system commands with user data
- Header Injection: Validate HTTP headers
- Log Injection: Sanitize logged data

### API Security

- All admin endpoints check authentication via middleware
- Input validation using `admin-panel/src/lib/validations/`
- CORS configured for cross-domain access with credentials
- Error messages never expose sensitive data

### Supabase Security & Admin Views

**Problem:** Admin views (e.g., `user_access_stats`) were marked as `UNRESTRICTED` in Supabase, exposing sensitive data to public API access because they were defined as `SECURITY DEFINER` without RLS or restricted permissions.

**Solution:**
- **Revoke Public Access:** Explicitly `REVOKE ALL` from `anon` and `authenticated` roles for admin views.
- **Service Role Access:** Grant `SELECT` strictly to `service_role`.
- **Internal Security Checks:** Add `WHERE (SELECT public.is_admin())` inside views as a defense-in-depth measure.
- **Security Invoker:** Prefer `security_invoker = on` where possible, but for admin views aggregating data across users (which normal users can't see), use `service_role` bypassing RLS in the API layer instead.

### API Architecture: Service Role Pattern

**Pattern:** For administrative actions (e.g., granting access, viewing global stats), do NOT rely on the authenticated user's client.

**Implementation:**
- Use a dedicated `createAdminClient()` helper that uses `SUPABASE_SERVICE_ROLE_KEY`.
- **CRITICAL:** Always verify admin privileges (e.g., `requireAdminApi()`) *before* initializing or using the admin client.
- This separates "Authentication" (who is calling?) from "Authorization/Data Access" (using system privileges to fetch data).

## Code Conventions

### Imports — strict ordering

1. Framework directive: `'use server'` or `'use client'` (first line, before imports)
2. Framework/platform: `next/...`, `react`, `next-intl`
3. Third-party: `zod`, `stripe`, `lucide-react`, `@supabase/*`, `@stripe/*`
4. Internal modules via path alias: `@/lib/...`, `@/hooks/...`, `@/components/...`, `@/types/...`
5. Type-only imports: `import type { Foo } from '...'` — always separate from value imports
6. Relative imports last: `./components/Foo`

```typescript
'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import type { PaymentConfigActionResult } from '@/types/payment-config';
```

### Path alias

`@/` maps to `admin-panel/src/`. Always use `@/` for intra-project imports — never relative `../`.

### TypeScript

- **`interface`** for object shapes: `interface PaymentMethodConfig { ... }`
- **`type`** for unions, aliases, mapped types: `type ConfigMode = 'automatic' | 'custom'`
- **Generics** for result wrappers: `PaymentConfigActionResult<T = void>`
- Suffix conventions: `...Input` (input DTOs), `...Result` (return types), `...Config` (configuration), `...Info` (display metadata)
- Prefer explicit return types on exported functions
- Use `import type` for type-only imports — never mix type and value imports

### Naming Conventions

| What                  | Convention           | Example                                  |
|-----------------------|----------------------|------------------------------------------|
| Files (lib/utils)     | kebab-case           | `payment-method-configs.ts`              |
| Files (components)    | PascalCase           | `PaymentMethodSettings.tsx`              |
| Files (hooks)         | camelCase, `use`     | `useProducts.ts`                         |
| Files (routes)        | Next.js convention   | `page.tsx`, `route.ts`, `layout.tsx`     |
| Interfaces/Types      | PascalCase           | `PaymentMethodConfig`                    |
| Functions             | camelCase, verb-first| `getProducts`, `validateEmail`           |
| Boolean fns           | `is`/`has` prefix    | `isValidStripePMCId`                     |
| Constants             | SCREAMING_SNAKE_CASE | `CACHE_TTL_HOURS`, `KNOWN_PAYMENT_METHODS`|
| React state           | `[val, setVal]`      | `[loading, setLoading]`                  |
| Components            | PascalCase, default export for pages | `export default function CheckoutPage` |
| Database              | snake_case           | `user_product_access`                    |
| API Routes            | kebab-case           | `/api/runtime-config`                    |

### React Patterns

- **Functional components only** — no class components
- **Server Components** by default (async functions, no directive needed)
- **Client Components** require `'use client'` directive at the top
- Use `useState` with explicit generic when type is not inferable: `useState<ConfigMode>('automatic')`
- Use `useEffect` with `[]` deps for initial data loads
- Use React `cache()` for server-side request deduplication
- Custom hooks: `use` prefix, return typed result interface

### Server Actions

- File starts with `'use server'`
- Validate all inputs with **Zod** schemas defined in the same file or imported from `@/lib/validations/`
- **Never throw** — return result objects: `{ success: boolean; data?: T; error?: string }`
- Call `revalidatePath()` after mutations
- Always create Supabase client via `await createClient()` from `@/lib/supabase/server`

### API Routes

- Export named HTTP handlers: `export async function POST(request: NextRequest)`
- Pattern: auth check → rate limit → parse input → validate → business logic → JSON response
- Return `NextResponse.json({ error: '...' }, { status: 4xx })` for errors
- Rate limit via `checkRateLimit()` from `@/lib/rate-limiting`

### Error Handling

- **Server actions / lib functions**: return `{ success: false, error: '...' }` — never throw
- **API routes**: `NextResponse.json({ error: '...' }, { status: code })`
- **Hooks / non-critical**: `console.error(...)` and return empty/default value
- **Console logging**: bracket-prefixed tags: `console.error('[functionName] Error:', error)`
- **Error extraction**: always `error instanceof Error ? error.message : 'Unknown error'`
- **CLI scripts**: `console.error(msg); process.exit(1)` for fatal errors

### Authentication Patterns

Use `createClient()` from appropriate Supabase client:
- Browser: `@/lib/supabase/client`
- Server Components: `@/lib/supabase/server`
- Middleware: `@/lib/supabase/middleware`
- API Routes: `@/lib/supabase/server`

### Documentation Style

- JSDoc block comments at the top of each file with `@see` references to related files/migrations
- Section separators in large files: `// ===== SECTION NAME =====`
- Security annotations in component headers when relevant

## Documentation release gate

[docs/release-docs.json](docs/release-docs.json) is the persistent documentation ledger.
Every non-merge `feat`, `fix`, or `perf` commit, and every commit with `!` or a
`BREAKING CHANGE:` footer, requires an entry keyed by its **full 40-character SHA**.
Ordinary `chore`, `test`, `docs`, `ci`, `refactor`, and untyped commits are technical;
use `feat`/`fix`/`perf` for behaviour changes, never relabel them to avoid this gate.
Merge commits are excluded; all their constituent commits are checked, including side branches.

After committing a behaviour change, add its entry in a follow-up `docs:` commit in
the same package (no rewriting history). Values are nonempty arrays of English paths
relative to `docs-site/src/content/docs/`, e.g. `["custom-checkout.md", "webhooks.md"]`.
Each path requires an existing EN **and** `pl/` file. A technical `fix` that changes
no documented behaviour may instead use `["none — specific reason"]`; `none` alone
is invalid. Do not delete old entries: stable tags scope validation to each release.

`release:bump` (including `--check`, used by release CI) refuses missing records,
invalid records, or missing pages **before writing versions**. It checks the range
from the latest reachable stable CalVer tag older than the target version to HEAD;
RC tags never replace that baseline. A clone without stable tags must fetch them.
`release:notes` validates the same range and appends links/reasons from the same
ledger to the corresponding change bullets. `--from` changes the notes range only;
it cannot shorten the documentation gate. No docs-skip flag exists.

Definition of done: update the relevant EN+PL documentation together with the
behaviour, add the ledger entry, and have the reviewer check both like tests.
Before **every** stable/RC tag, the release agent must read the full changes and
ledger, open every referenced page, compare its claims with current code
(`file:line` evidence in the private release tracker), fix discrepancies, review
all `none` reasons, and successfully build `docs-site`. A passing ledger proves
coverage and file existence; this mandatory review proves content accuracy.

## Development Guidelines

### When Making Changes

1. **Security First**: Every change must consider security implications
2. **Test RLS Policies**: Changes to database schema require testing RLS policies
3. **Validate Inputs**: All user inputs must be validated client-side AND server-side
4. **Rate Limiting**: New public endpoints must enforce rate limits
5. **Audit Logging**: Admin actions are logged to `audit_log` with `performed_by` = the admin's auth user UUID (never an e-mail). A **change in the database** writes its entry in the same transaction as the change, inside an RPC (e.g. `save_invoicing_config`, `mutate_access_audited`, `issue_license_with_audit`, `set_invoice_recipient_enabled`): a refused entry changes nothing and no entry exists for a change that did not happen — never "entry first, change, delete the entry on error" (a killed process leaves a false entry). An action whose **effect is outside the database** (system upgrade, invoice at the provider) records an explicit INTENT with `recordAuditEntry` (`admin-panel/src/lib/audit/audit-entry.ts`) before it starts — action named as a request (`*_requested`), a failure added as a separate outcome entry, nothing deleted; such an entry is not proof the effect happened
6. **TypeScript Strict**: All TypeScript must pass strict mode checks
7. **Error Handling**: Never expose sensitive information in error messages
8. **No Workarounds**: NEVER implement quick fixes or workarounds just to make something work. Always find and fix the root cause. Follow best practices and maintain code quality. Update dependencies when needed instead of patching around issues.

### Integrations: webhooks, not direct integrations

Sellf does **not** build direct integrations with external systems (invoicing, CRM, mailing, accounting…) — every
system has too many cases to support. Sellf emits a signed webhook for **every** business event and status change
(order placed / awaiting payment / paid / completed / overdue / cancelled, refund, dispute, subscription lifecycle,
lead, license…), and each seller builds their integration on top (n8n, Make, own code). The payloads are a contract
from the receiver's side: a receiver must be able to act on them alone (IDs, statuses, amounts, periods, links).
The existing `InvoiceProvider`/Fakturownia stays for sellers who want it, but no new direct integrations.

### Buyer email channel

`shop_config.supabase_buyer_emails` is false on new shops, true for existing installations on upgrade. Settings → Shop exposes the validated admin-only toggle. `deliverMagicLink` strips transactional context when off and skips notification-only messages; authentication and guest access links remain. Retry workers apply the current policy. `order.participants_needed` carries the personal link for each reminder stage, `license.issued` adds `licenseKey` at signed delivery time, and `purchase.completed` includes entitled event details under `buyerMail`. See docs-site buyer-emails pages for Mailstack setup.

E2E: the setting is one row shared by every Playwright worker. Specs never save/restore it themselves; they take the cross-worker lease in `tests/helpers/buyer-email-setting-playwright.ts` (`useSupabaseBuyerEmails()` = needs it on, `holdBuyerEmailSettingExclusively()` = flips it). The first holder saves the value, the last restores it.

### Committed business events

`public.business_events` records access, seat and abandoned-order transitions in the same transaction as the change.
One shared producer (`capture_business_event`) includes saved dates, state transitions, actor and reason, including guest claims.
Administrative access mutations use `mutate_access` so actor context and data changes commit together.
`src/lib/services/business-events.ts` leases these records and hands them to the existing signed webhook queue with stable keys.
Instrumentation starts the production worker every 30 seconds; `/api/cron?job=business-events` is the external scheduler entry point.
The same worker captures natural access expiry, including renewed grants; test fixtures and builds do not start its timer.

Product CRUD uses `capture_product_lifecycle_event` and the same outbox for
`product.created/updated/deleted`. `product_catalogue_snapshot` defines public fields and
minor-unit prices; `products.webhook_revision` is database-owned. No-op/protected-only
writes are silent. Product routing is saved before cascading deletes; the worker removes
internal routing metadata before signed delivery. See docs-site webhooks PL/EN.

### Product archive

"Delete" never removes sales records. `remove_product_as` (service role, row-locked) deletes a
product without history and archives one with orders, licenses, buyer access, subscriptions or
affiliate rules (`archived_at` set, `is_active=false`, enforced by `products_archived_not_active`).
`DELETE /api/v1/products/:id?permanent=true` deletes only archived products; `payment_transactions`,
`payment_line_items`, `refund_requests` and `issued_licenses` use `ON DELETE SET NULL` and keep the
purchase-time `product_name` (orders, licenses, subscriptions). Bundle membership blocks archiving
and deletion (2BP01); `impact.bundleReferences` identifies the containing bundles. Active subscriptions
(trialing, active, past_due, incomplete), upcoming reservations and partner commissions also block a permanent delete
(55006); past reservations are detached, affiliate rules (append-only except during this delete,
`sellf.deleting_product`) are removed after the seller explicitly unlinks any containing bundles.
`restore_product_as` returns a product inactive. Archived products cannot become new bundle components;
`validate_bundle_item` and `replace_bundle_items` lock product rows in UUID order, conflicting with archival updates.
Existing bundle offers show every component through public membership plus restricted server-side metadata reads.
An archived product is invisible to the public (RLS, waitlist included) but its buyers keep the content:
RLS branch `owns_product_access`, `servesBuyerContent`, `/p/[slug]` reads it through the buyer session.
`GET /api/v1/products` hides archived products unless `status=archived`, so every admin picker
excludes them. Panel: `ProductRemoveDialog` (impact from `/deletion-impact`), "Archiwum" filter.

### Free checkout field context

Free magic-link requests validate custom answers before email and persist them in service-only `free_grant_contexts`.
The redirect carries only an opaque request UUID; authenticated lookup is bound to the verified email and product.
`grant_free_with_context` copies answers into `user_product_access.custom_field_values` before the access event is captured.
The signer and lead event read that saved snapshot. Other-login pending grants consult the same store even without an auth metadata marker.
The older marker RPC remains supported for existing links; consumed contexts expire separately from the durable access snapshot.
Manual license domains follow the product's `_sellf_license_domain` definition; products without that field issue unbound tokens.

### When Adding Features

1. **Database First**: Design schema with RLS policies before implementing
2. **API Security**: Protect endpoints with authentication checks
3. **Documentation**: Update AGENTS.md if architecture changes
4. **Internationalization**: Add translations to both `en.json` and `pl.json`
5. **Performance**: Consider caching strategies for expensive operations

### When Fixing Bugs

1. **Root Cause**: Understand the root cause before fixing
2. **Security Impact**: Check if bug has security implications
3. **Test Coverage**: Ensure fix doesn't break existing functionality
4. **Audit Trail**: Check audit logs if bug relates to admin actions

### Database Migrations

#### Release migration policy (MANDATORY)

Sellers update Sellf themselves from the admin panel, so an upgrade must be all-or-nothing and
the migration history must stay reviewable. Rules:

1. **During a cycle** you may add migrations freely on feature/dev branches, one per change.
   Each new migration is appended at the END of `supabase/migration-order.txt` and ships with the
   refreshed `supabase/schema.snapshot.sql` in the same commit (`cd admin-panel && bun run schema:snapshot`).
   The snapshot needs the pinned Supabase CLI (`PINNED_SUPABASE_CLI` in `scripts/schema-snapshot.ts`); point
   `SUPABASE_BIN` at that binary when the one on PATH differs.
2. **Before the release gate** the release branch is tidied: all migrations added since the last
   release tag are consolidated into **as few files as practical, sensibly grouped by area** (2026.12.0: one file,
   with area headings inside; the lint limit of **8** is only a safety net). Fix-ups of a migration from
   the same cycle (e.g. `*_repair`, `*_followup`) are folded into the file they fix. This is the
   only moment a migration may be rewritten — it has not been released yet. The entries after the
   last tag in `supabase/migration-order.txt` are rewritten with them (released entries never).
3. **Never edit a migration that is in a released tag** (`git diff --name-only <last-tag> -- supabase/migrations`
   must show only additions). After a tag, migrations are append-only.
4. **Consolidation is correct when the schema snapshot does not change**: `bun run schema:check`
   (admin-panel) passes with the consolidated files and `supabase/schema.snapshot.sql` is untouched
   in the consolidation commit. The check builds a clean database from all migrations and compares
   with the snapshot: `pg_dump --schema-only --no-privileges` of public and postgrest (only the
   version banner and the random `\restrict` key are dropped; function bodies stay byte for byte),
   privileges as canonical records (object, grantee, privilege, grantor, grant option — the order
   grants were made in does not matter) for public, postgrest and the auth/storage/cron tables,
   triggers outside public with their enabled state, RLS flags of platform tables, policies outside
   public, storage buckets, the full `cron.job` rows (schedule, active, database, user, command),
   extensions and row counts per public table; a difference fails with the diff. Never refresh the
   snapshot to make a consolidation pass. (Replaces the manual two-database proof for the schema;
   the probes for what it must catch are DB tests in `schema-snapshot-probes.integration.test.ts`.)
   **The snapshot and the row counts do NOT prove that configuration or dictionary data is
   equivalent** (a changed default setting or list value keeps the same count): for migrations that
   insert or change such rows, the proof is the upgrade rehearsal on a copy of production data
   (point 9 and the sellf-release skill).
5. **Shared test environments (TEST, demo) never get migrations applied or registered by hand.**
   Never mark migrations as applied in their registry (it hides failures).
   They get a real update with the release runner: a candidate goes there only as a real upgrade,
   and an environment that received unreleased migrations is reset to the released schema and
   upgraded for real.
6. **Upgrade runners apply all pending migrations in ONE transaction** (`admin-panel/scripts/upgrade.sh`,
   Stackpilot `local/setup-supabase-migrations.sh`) so a failure rolls everything back.
7. Enforcement (CI `Migration lint` on every push/PR touching migrations, and the blocking
   `migrations` job of the release build that `build` and `docker` need): `lint:migrations` fails
   when a released migration file was modified or deleted, or `supabase/migration-order.txt` is
   wrong (see below); `schema:check` fails when the snapshot differs. Only the release build runs
   `lint:migrations --release` (against the previous tag), which also fails when more than 8
   migrations were added since that tag, so an unconsolidated release cannot be built.
8. **Transport size:** the updater shipped with 2026.11.0 and later streams SQL and JSON from
   files, so it has no per-file size limit. Releases requiring it set `MIN_UPDATER_VERSION=2`;
   CI then publishes only the v2 signed manifest. Installations on **2026.10.6 or earlier must
   first update to 2026.11.0**, then to 2026.12.0. The 11.0 bridge retains SQL ≤120000 bytes and
   complete JSON RPC payload ≤128000 bytes: its first hop still runs the installed 10.6 runner,
   whose `jq --arg` / `curl -d` arguments are limited by Linux `MAX_ARG_STRLEN` (131072 bytes).
9. **Before release, rehearse locally on a disposable copy of the production backup on Linux.**
   Run the installed previous-release bootstrap and candidate stage 2, require all pending SQL
   to apply in one transaction, and compare schema and configuration/dictionary content with the
   original source migrations. Also require the installed 10.6 runner to refuse a release that
   requires updater 2 before changing code or schema (no legacy manifest). A direct 10.6 SQL
   transport probe is diagnostic only; the supported upgrade path goes through 11.0.
10. **Migration order file** `supabase/migration-order.txt`: one migration per line in apply order
   (strictly ascending timestamps), only ever appended at the end, so two branches adding a migration
   conflict in git instead of merging in a silently wrong order. `lint:migrations` fails for a file
   missing from the list or an entry without a file, duplicates, malformed or unsorted entries, and
   any change to the entries of the last release tag (they are a fixed prefix; found with
   `git describe`, override `MIGRATION_ORDER_BASE=<tag>`). Resolve an order conflict by keeping both
   lines in timestamp order. The file lives outside `supabase/migrations` so the tarball's
   migrations directory stays `.sql`-only for installed runners.

The version-2 updater verifies and extracts the release, then `exec`s the
`# sellf-upgrade-stage2:1` entry in the downloaded `scripts/upgrade.sh` with the
same token, installation, log/progress paths and inherited flock descriptor 200.
Backup, migrations, swap, health and code rollback therefore use that release's
runner. Packages without that marker use the installed fallback. The stage-2
arguments are an internal protocol for an already-verified private extraction.
`MIN_UPDATER_VERSION=2` in 2026.12.0 requires the bootstrap shipped with 2026.11.0;
11.0 used minimum 1 as the bridge for unversioned 10.6. `UPDATER_VERSION=2` identifies the new bootstrap. Both update APIs
check the signed minimum before launch; the shell checks again before extraction.
A first hop from an already-installed 10.6/4982c3de still uses that old runner:
new release code cannot retrofit delegation or version checks into a running old
script. Update to 2026.11.0 first; 2026.12.0 deliberately has no legacy signed manifest.
Since 2026.12.0 both runners (Sellf stage 2 `migration-batch` block, Stackpilot
`apps/sellf/apply-migrations.sh`) send all pending files in ONE `apply_migration`
call: each file is wrapped in a `DO` block whose exception names the file, the
batch inserts the registry rows of all but the last file and the RPC records the
last one, all in the RPC's single transaction. No new RPC is needed, so 10.6+
databases work unchanged. Pending files are matched by timestamp. A batch reported
as `skipped` (registry changed meanwhile) is a failure. Only a request that never
left the server (curl exit 6/7; refused connection or DNS error in Stackpilot)
counts as a certain rollback without asking the database. Any answer to a sent
request, a database error included, may follow a COMMIT (or come from a gateway)
and is settled by re-reading `get_migration_status`. Only one JSON list of entries
whose `version` starts with a 14-digit timestamp counts as a reading; `{}`, an
object, HTML, an empty body or `success:false` do not. All batch versions present
-> applied, the new version starts; none (read twice, 15 s apart) -> rolled back,
old code restored; partial, unreadable or malformed -> `migration_state_unknown`:
the application stays stopped (neither version runs on a database in an unknown
state) and the message says to check `supabase_migrations.schema_migrations`.
Stackpilot exits 4 in that case. An empty registry is not proof of a rollback: a
transaction that commits more than 15 s after the connection broke would be
missed (no RPC can wait for the batch's lock on databases older than this release).
Before swapping files the runner requires `pm2 stop` to succeed and `pm2 jlist` to
report the process stopped; otherwise it ends with `pm2_stop_failed` before any
file or database change and starts the installed version again if the stop
attempt left it down. When PM2 then does not report it online, the code is
`pm2_stop_failed_offline` and the message says files and database are unchanged
but PM2 does not confirm the application runs (never "the shop is still running"). `.env.local` values are read with Node `parseEnv`.
`/api/v1/system/upgrade-status` passes validated `code`/`details`
(`sanitizeUpdateFailure`); message, cause, GitHub message and the panel fallback go
through `sanitizeUpdateText` (control and direction characters and markup removed,
key-like values and configured `*KEY*`/`*SECRET*`/`*TOKEN*`/`*PASSWORD*` values
replaced with `[redacted]`, length bounded; values of URL/`name=value`
parameters named like key, token, secret, password, signature are redacted, while a
base64-like run counts only as a standalone token, so URLs and file names stay). Stackpilot's Management-API fallback
for a database without the RPC still applies files one by one.

The bootstrap finds the latest release through the `github.com/<repo>/releases/latest`
redirect and downloads `releases/download/<tag>/<file>`; it never calls
api.github.com (60 requests/hour per address, exhausted behind shared NAT). Every
failure before backup goes through `fail_unchanged`, which writes `code` +
`details` (`http_status`, `github_message`, `retry_at`, `asset`,
`installed_version`) into the progress file and appends "Nothing was changed; the
shop is still running version X." The panel localizes known codes
(`src/lib/system/update-failure.ts`); unknown codes show the English message.
`src/lib/system/github-release.ts` is the TypeScript counterpart used by
`/api/v1/system/update-check` and the updater compatibility check. The upgrade API
has no time-window rate limit: it refuses only while a request is still checking
the release, within 10 s of a launch whose progress has not failed, or while
`flock` reports the instance lock held (`src/lib/system/upgrade-lock.ts`).

Since 2026.12.0 the runner applies only the files listed in the release's
`supabase/migrations/` and replaces the installed `supabase/` directory as a
whole (`supabase.next`, then swap). Before backup, PM2 stop or any RPC write it
stops with a plain error when a timestamp repeats in the release, or when the
database registry records a release timestamp under a different name. The panel
reports success only for the script's `step:"done"`. Stackpilot follows the same
rule.

When creating new migrations:
```bash
npx supabase migration new descriptive_name
```

Migration checklist:
- [ ] RLS enabled + at least one explicit policy per table (see Security Rules #1)
- [ ] Grants: explicit per-table REVOKE/GRANT, never blanket (see Security Rules #5)
- [ ] Admin checks use `(select public.is_admin())` not inline EXISTS (see Security Rules #2)
- [ ] Service role checks use `(select auth.role())` not current_setting (see Security Rules #3)
- [ ] SECURITY DEFINER functions have `SET search_path = ''` (see Security Rules #4)
- [ ] INSERT policies validate ownership, never `WITH CHECK (true)` (see Security Rules #6)
- [ ] Functions defined BEFORE policies that reference them (see Security Rules #8)
- [ ] Utility functions: REVOKE EXECUTE from anon/authenticated (see Security Rules #7)
- [ ] Test policies with different user roles
- [ ] Add indexes for foreign keys and frequently queried columns
- [ ] Validate all constraints and checks
- [ ] Appended to `supabase/migration-order.txt` and `supabase/schema.snapshot.sql` refreshed (`bun run schema:snapshot`) in the same commit
- [ ] Test with `npx supabase db reset`
- [ ] Add realistic sample data to `supabase/seed.sql`
- [ ] Verify new migrations using `docker exec` SQL queries

### TypeScript Type Generation

After schema changes, regenerate types:
```bash
npx supabase gen types typescript --local > admin-panel/src/types/database.ts
```

This ensures type safety between database and TypeScript code.

### Database Management (SQL)

To execute SQL queries directly on the local database, use `docker exec` with the project-specific container name.

1. **Find the container name**: `docker ps` (look for `supabase_db_<project_name>`)
2. **Execute SQL**:
   ```bash
   docker exec -i supabase_db_sellf psql -U postgres -c "SELECT * FROM users;"
   ```
   *Replace `supabase_db_sellf` with your actual container name if different.*

**CRITICAL MANDATES for DB Changes:**
- **Representative Data**: Always add realistic sample data to `supabase/seed.sql` whenever the schema changes.
- **Verification**: Always test new migrations or functions using the `docker exec` method described above before finalizing.

## Key Implementation Details

### Public Product Discovery

`/sitemap.xml` is a dynamic index of `/sitemaps/<cursor>.xml` chunks (1,000 products
per keyset query). Only active, listed, currently available products are included.
English product canonicals are `/p/<slug>`, Polish canonicals `/pl/p/<slug>`.
For listed products, visitors without access see the shared `ProductPurchasePage`
at `/p/<slug>` with Product JSON-LD; existing buyers retain the content view.
Contextual purchase links continue to redirect to the non-indexed checkout.

### Storefront Template Snapshots

Per-product offers use `product_offer_config` and `product_offer_history`, keyed by
product UUID and `(product_id, revision)` respectively. They store presentation
only, outside product projections and the storefront singleton. Absent rows/null
publication and disabled publication are opted out; drafts never enable a public
page. Both JSON columns use the frozen `offerConfigSchema` and independent 100KiB
stored limits. `offer-repository.ts` accepts caller-authorized clients and returns
only published presentation for public use; callers must check canonical product
visibility/rights. History reads are product-scoped, descending and bounded.
`offer-lifecycle.ts` reuses issued template principals and independent READ/WRITE/ACTIVATE
scopes. `mutate_product_offer` locks the canonical product before lazy initialization;
revision zero is the unpublished baseline, and changes append history and audit atomically.
Publication accepts only a current saved-draft revision; rollback rechecks the frozen
offer grammar, local appearance rights and product visibility. Null rollback opts out.
The dashboard templates workspace offers name-based product selection and shares
SlotEditor, TemplateHistory and the inert `/template-preview/[revision]` page using
product context. Public `/offer/[slug]` renders only enabled published offers for active listed products,
using the shared route-bound offer-default recipe/section dispatcher. Product/price/window
reads remain authoritative; only published offer presentation uses bounded public caching.
Batched details routing runs after catalogue caches, using `/offer` for opted-in products
and `/p` otherwise; buy always reaches core checkout. Direct `/p` keeps RC purchase-in-place,
contextual redirects and buyer content. Local appearance rights are rechecked after caching;
expiry preserves enabled free presentation and stored copy.


The installed `storefront-c` entry composes the frozen author hero, biography,
product paths, projects, optional starters, compact catalogue, FAQ and closing.
It uses D-056 descriptors and its own confirmation plus Pro. Optional portrait
and project media IDs resolve existing public product covers by product UUID;
editor pickers show product names. Absent images are omitted, with no media store
or biography route. The additive C migration owns the current generated schema;
released Phase 1/A/B migrations remain unchanged.

The installed `storefront-b` entry composes the frozen search hero, six-product
featured grid, compact catalogue, optional starter, FAQ and catalogue closing.
It uses D-056 descriptors/anchored intent, bounded featured bindings, and its own
confirmation plus Pro. The additive C migration owns the current generated config
schema; released Phase 1 and A migrations remain unchanged.

The installed `storefront-a` entry composes the frozen Phase 2 offer-focus,
comparison and compact variants with the existing categories/starters/FAQ/closing.
Its default section order is anchored by descriptors; strict section intent permits optional visibility and declared variants while the catalogue remains required. Runtime schemas
adopt A from the frozen `base-schemas.ts`/`phase2-contracts.ts` grammar. The additive
C migration owns the current generated config schema; never regenerate released
Phase 1 SQL. See `docs/templates/phase2-contracts.md` for the adoption boundary.

`storefront_config` is a boolean-keyed singleton holding the current revision,
draft and published configuration. `storefront_config_history` retains complete
draft/published pairs by revision. Both start at revision 0 with the free default
selection; seller content and retained template settings live inside these JSON
snapshots. Draft and published values each have a 102400-byte stored UTF-8 limit;
revisions stay within JavaScript's safe integer range.

Section intent uses `overridesByTemplate.<template>.sections.<id>.visibility`
and `.variant`; the pre-release hidden/variants fields are not supported.
`section-descriptors.ts` supplies the finite wire domains, visibility defaults and
placement anchors. `effectiveLayout()` is the shared interpretation for rendering,
authoring and diagnostics. Reads accept unique known order subsets (≤32); draft
writers normalize explicit orders to complete resolved lists, including inactive
templates. Resetting order removes it to inherit defaults. The resolver release
gate enumerates every legacy order/visibility combination for default and D;
compatible additions must preserve every previously supported composition.

Server-only reads live in `src/lib/storefront-templates/repository.ts` and accept
caller-authorized Supabase clients. Public rendering uses the published-only
projection; private reads include the draft and bounded, descending history pages.
Reuse `validateConfig()` and `revisionSchema` when handling these snapshots.
`storefront_config_stored_bytes(jsonb)` supplies the authoritative stored size.
Private mutation primitives live in `src/lib/storefront-templates/mutations.ts`.
Obtain principals through its session/API-key verification functions; serialized
principal objects are not accepted. The service-only `mutate_storefront_config`
RPC locks the singleton and writes config/history/audit together. Template
READ/WRITE/ACTIVATE scopes are independent; existing keys retain their scopes.
The shared `lifecycle.ts` supplies private read/validate/diff/history and mutation
operations; `actions/storefront-templates.ts` supplies the session action. Draft,
reset and import authoring are admin-only but permit Pro selections and tokens
without activation rights. Publish/rollback check the local license snapshot,
resolver support, resolved contrast and bounded current public bindings before
the locked RPC. Publish accepts only a revision, never caller config. Resets
accept only declared fields and remove stored leaves; they preserve content.
Post-commit invalidation failure returns a warning without undoing publication.
HTTP API adapters remain later tasks.

Offline authoring uses `bun run template:check -- --config file --json` (or
`--recipe file`). `--mode publish --fixture file` checks supplied public bindings;
it does not attest live rights or publication readiness. `--print-schema config`
(or `recipe`) and `--capabilities` generate contracts from Zod/registry sources;
standalone JSON Schema files are not committed. `template:schema` targets the
current config block in the C migration and the offer snapshot schema. It validates
the frozen A/B and RC config/marketing blocks without rewriting them. The Phase 1
storefront block stays frozen;
released migration shapes must remain immutable. No renderer or instance connection
is needed for CLI checks.

SQL config and marketing validation uses the bounded internal JSON-Schema subset
validator (D-057), without a production `pg_jsonschema` dependency. The unreleased
A migration extends RC's subset with `minItems` and reviewed plain-label/HTTPS
patterns. Generators reject unsupported keywords, formats and patterns before
writing; reviewed translations live in `admin-panel/scripts/storefront-schema-subset.ts`.
`supabase/tests/jsonschema-regression.py --phase2 --prepare`, then `--phase2 --rpc`
and `--phase2 --parity` prove all nine migrations through the real non-superuser
service_role HTTP RPC on disposable `sellf-p2d057` (55440–55449), then install the
reference extension solely for corpus parity. The default profile retains RC's
`sellf-rcjson` regression. Keep the adversarial corpus and reference version gate.
Depth, shared node budget and stored-byte bounds remain unchanged; generic helpers
are service-only. The pure fixed-schema marketing wrapper permits all authenticated
roles so authenticated admin product writes under RLS can invoke its CHECK.

Public catalogue inputs live in `src/lib/storefront-templates/catalogue.ts`.
They accept caller-authorized service clients and use service-only, bounded
read RPCs; public route callers must apply application rate limits. Pages use
canonical product names in both locales, fixed `created_at DESC, id ASC` keysets,
and filter-bound cursors. Default groups have independent cursors (24 per group,
72 total); product/category bindings are batched and starter order is retained.
Neutral first catalogue pages use `boundedPublicRead`, keyed by locale, group, fixed sort version and page size. One indexed aggregate supplies the next active/listed availability or sale boundary, including products absent from the page. Arbitrary search, filters, cursor pages and bindings remain uncached. Public page renders have no application limiter; the catalogue API limits each bounded batch interaction once. Public
config, shop config and product-by-slug reads reuse `boundedPublicRead`: tagged entries
carry the original read time and an absolute deadline (at most 60 seconds, clipped
to product availability/sale boundaries). Expired/cache-failed reads fall back to
authoritative reads or unavailable results. Optional shop Redis stores the same
envelope/deadline; it cannot renew the age. Only explicit public projections enter
these caches; rights, access, drafts and request identity stay outside.

Public `/` and `/store` share `PublicStorefrontPage` and the published-only,
read-only `loadPublicStorefront` orchestrator. `resolveSelection` expands
registered recipes and retained active overrides; `resolvePresentation` supplies
concrete public section props to `StorefrontComposition`. Callers pass a digest of
the public model as `renderKey` so replaced snapshots reset catalogue state.
The core caller must
supply current allowed template IDs; absent grants permit only free default. Public appearance is resolved by `public-theme.ts` from core defaults, the effective
registry entry and strict partial seller overrides. `loadPublicStorefront` reuses
its published read; appearance and leaf origins stay outside section props.
`PublicThemeShell` maps approved variables before hydration; `/p/[slug]`,
`/checkout/[slug]`, `/login`, `/terms` and `/privacy` use the protected subset through
`loadProtectedThemeData`. Other routes and dashboard chrome retain core branding.
Core theme preference controls mode, including CSS system fallback without scripts.
Both storefront and protected selection obtain allowed template IDs from the current
local platform tier snapshot. `license/public-snapshot.ts` refreshes this snapshot
in the Node instrumentation background scheduler every 30 seconds. Remote JWKS
refresh runs at startup and every 12 hours; an unknown local key ID can trigger
an earlier attempt at most once per hour (failed attempts count). Public readers
perform no licensing network or database requests. Unknown/cold/older-than-60-second
snapshots resolve free, and credential expiry clamps the lifetime exactly. A
failed database read retains the previous tier only until its existing deadline. The
release-shipped `license/platform-jwks.json` is the platform JWKS snapshot fetched
from the existing platform endpoint on 2026-10-16; refresh it from that endpoint
when preparing releases. Optional `SELLF_JWKS_FALLBACK` and background-refreshed
keys supplement it. Admin license verification retains its existing resolver.
Template selection, seller token customization and watermark removal use separate
feature checks. Mutation preflight checks session/key scope before platform reads,
then validates the stored candidate before creating the mutation client;
activation requires current template/theme rights even for unchanged overrides.
The locked RPC revision check protects the preflight snapshot. The dashboard
templates editor includes appearance controls with resolved origins,
contrast feedback and revision-bound leaf resets. Its explicit legacy import reads
`data/active-theme.json` without runtime file writes and records its original byte
length and SHA-256 in the shared legacy-import revision's atomic audit metadata. Nonzero legacy-import history
prevents repeated conversion; existing overrides win and subsequent public appearance
edits write only configuration snapshots. Public cache deadlines and post-commit
product/taxonomy invalidation bound freshness.
Private previews use `preparePreview` with an issued READ principal and a current
stored draft revision. `/template-preview/[revision]` is a dynamic session-admin
page outside the locale session layout. Proxy sets no-store/noindex, locale and
a script-blocking CSP; the composition is inert server-rendered HTML using normal
same-origin Next CSS and the shared core fonts. Its URL lease expires after ten
minutes; stale revisions are rejected before and after preparing the model.
There is no compilation, loopback request or HTML/CSS extraction. The scoped
`/api/v1/templates` routes reuse the lifecycle with independent READ,
WRITE and ACTIVATE grants and a streaming 131072-byte envelope; raw config values
retain their separate 102400-byte limit. Preview POST returns typed metadata plus
`previewPath` for this same page; callers send their READ key in Authorization or
X-API-Key headers on page requests, never in the URL. Session callers retain origin
checks. Each preview page request reauthenticates and checks the draft revision and
ten-minute lease; there is no portable HTML adapter. History delegates diff/rollback
to the
lifecycle; publishing an older draft first shows its diff and explicitly confirms
replacement of the current draft. A failed publish reports the saved-draft state.
TaskNav and Catalogue share target-scoped filter/state events; URL search/category
fallbacks use the same bounded initial loaders. Public content renders during auth
initialization; only empty-shop onboarding depends on the resolved admin session.

Template credentials are separate from presentation snapshots in `template_credentials`.
The server-only `template-credentials.ts` repository reuses issued template principals,
independent READ/WRITE scopes and APP_ENCRYPTION_KEY encryption. Its service-only
`save_template_credential` RPC rechecks the actor/key and writes the credential plus
status-only audit metadata atomically. Saving resets verification to `unknown`;
status readers return only template ID, state and verification time. `/api/v1/templates/licenses` GET/POST exposes status/entry with independent READ/WRITE
permissions and a 16384-byte streamed request bound. Over MCP, `get_template_licenses` is a
generated tool; saving a key (`save_template_license`) is excluded from MCP. Saving never publishes.
Node instrumentation refreshes the separate template snapshot every 30 seconds.
Public readers perform no credential/database/issuer I/O and combine fresh key grants
with the independent local platform tier. Confirmations expire within 60 seconds or
at credential expiry; failed refreshes retain only the original deadline. The
service-only `record_template_credential_status` RPC compares the encrypted value,
retains confirmed revocation and audits status atomically. Replacing a key clears
its local grant and resets stored status to unknown.
`SELLF_TEMPLATE_LICENSE_POLICIES` is a server-only operator JSON array (empty by
default): each strict policy contains templateId, saleProductId, issuerId,
trustedKeyIds, edition, productionHost, equivalentHosts, keys (`kid`, `issuerId`,
`pem` for pinned P-256 public keys), and an HTTPS revocationUrl using the existing
seller/prefix `order_hashes` protocol. No submitted key supplies trust anchors or
endpoints. Unknown policies/keys cannot activate. Q2 still blocks real sale pins;
synthetic fixtures grant no shipped A/B/C entry. Key rotation requires reviewed
operator pins; background revocation requests use bounded bodies/timeouts.

### API v1 operation registry (OpenAPI)

Every `/api/v1` route handler has one entry in `admin-panel/src/lib/api/openapi/operations.ts`
(`operationId`, group, `x-required-scope`, summary, query, body, response). Bodies, queries and
responses reference the route's own zod validators — never a hand-written copy; routes that still
validate by hand carry a short `bodyHint`. `src/lib/api/openapi/spec.ts` turns the registry into
OpenAPI 3.1, served publicly at `GET /api/v1/openapi.json` (relative server URL, ETag, 5-min cache).

**Adding or changing a v1 route = updating its registry entry.** `bun run test:api-contract`
(in PR CI and the release build) fails on a route without an entry or a stale entry (any HTTP
method and export form; only the standard CORS preflight OPTIONS — `handleCorsPreFlight` or an empty
204 with CORS-only headers — is skipped), on a scope or query
parameter that differs from what the route source checks/reads, on a flow the reader cannot follow
(computed scope list, searchParams passed on, non-literal name — declare `queryFromRoute` or make
it literal; a nested function with checks that is passed on instead of called), and on an invalid
OpenAPI document. Nested functions count only when the handler calls them by name or invokes them
in place. The reader works on the TypeScript AST
(`tests/unit/lib/api/route-inventory.ts`), so comments never count. Product responses are checked
against the spec with Ajv (`openapi-product-responses.test.ts`, SQL nulls; `ProductResponseDTO` is a
read schema mirroring `schema.snapshot.sql`, not the input validator); offers and the storefront
against a running app in `tests/api/openapi-responses.test.ts`. A validator you
want in the document must be exported from `src/lib/` (route files may only export handlers).

The API part of both `llms.txt` files (`admin-panel/public/llms.txt`, `docs-site/public/llms.txt`) is
generated from the same document (`src/lib/api/openapi/llms.ts`: agent instructions from `info`,
group descriptions from `API_TAGS`, one line per operation) between `BEGIN/END GENERATED` markers;
the rest of each file is hand-written. `tests/unit/lib/api/llms-txt.test.ts` (in `test:api-contract`)
fails when a block is stale — run `bun run llms:update` in `admin-panel/`. Every MCP tool name written
in docs-site, `skills/`, `docs/`, README, FEATURES, BACKLOG or llms.txt must exist in the generated
list (`tests/unit/lib/mcp/tool-names-in-docs.test.ts`).

### MCP endpoint (generated from the registry)

`POST /api/mcp` (`src/app/api/mcp/route.ts`) is a stateless Streamable HTTP MCP server built on
`@modelcontextprotocol/server`. `src/lib/mcp/operations.ts` turns the OpenAPI document into tools:
one per operation that has `x-required-scope`, BearerAuth security and no `x-mcp.exclude` (session-only
and public operations drop out by themselves); `$ref`s are inlined; the tool name is the `operationId`.
Zero business logic and zero hand-written tools: **a new v1 operation becomes an MCP tool through its
registry entry**; hide one with `mcpExclude: true`.

- Auth: `Authorization: Bearer <API key>` only, via `authenticateApiKeyPrincipal` (panel session cookies are
  refused and never forwarded). A key sees the operations `hasScope` allows (same rule as the API).
- Each tool call is an HTTP request to this same process (`SELLF_INTERNAL_URL`, default
  `http://127.0.0.1:$PORT`, never a Host-derived address) at `/api/v1/...` with the caller's Authorization
  and client-IP headers, so scopes, rate limits, demo mode and audit are the API's. The MCP request itself
  also counts once against the key's rate limit. API status ≥ 400 → `isError` with the API's JSON.
- `?mode=compact` exposes `search_operations` + `call_operation` (full scope ≈ 100 tools, ~190 KB).
- Tests: `tests/unit/lib/mcp/` (generation, scope, compact, `$ref`, docs recipes vs schemas),
  `tests/unit/api/mcp-route.test.ts` (auth boundary, forwarding), `tests/api/mcp.test.ts` (official SDK
  client against the running app). OAuth (Claude.ai / ChatGPT connectors) is not implemented yet.

### Runtime Configuration

**RuntimeConfig API** (`/api/runtime-config`):
- Exposes safe client-side config (Supabase URL, Stripe publishable key, etc.)
- Used by admin panel frontend
- Cached for 5 minutes

### Order placement primitives

`place_order(jsonb,jsonb)` stores a version-1 pricing snapshot and its lines atomically;
only service_role can call it. Stripe orders start pending; bank transfers start
awaiting_payment with local tax snapshots and redeem a reserved coupon immediately.
`cancel_unpaid_order(uuid,text)` cancels unpaid transfers, returns the coupon once,
and records the reason through `log_admin_action`. The one-time Elements checkout uses the typed `placeOrder` wrapper and shared snapshot
builder; embedded checkout retains the legacy Stripe path. List prices remain in `total_price`; `discounted_total` stores
major units after coupon. Guest purchases additionally support `transaction_id`.
`_order_grant_and_record` shares access grants, bundle components, saved bump durations,
guest recording, quantity counters and explicit coupon modes. Stripe completion uses
exact saved pricing for snapshot orders and retains legacy validation otherwise;
its result reports `pricing_source`. `complete_offline_order(uuid,numeric)` locks an
awaiting transfer, checks its saved amount and completes it once without consuming
the coupon again. These helpers are service-only. Confirmed guest claiming joins
by `transaction_id`, falling back to the session only for legacy guest rows.
Paid-order fulfillment accepts a Stripe or offline provider context. Stripe callers
use `fulfillStripeOrder`; offline uses saved line tax and the transaction UUID for
license orders and delivery, adding `orderId` and `orderNumber` to its payload.
The affiliate worker uses offline creation time and mode from the transaction.
Subscription checkout keeps buyer metadata on Stripe when no pending payment row
exists; one-time checkout still requires its pending row. Dynamic subscription
intents carry server-written product, user and subscription metadata. Invoice
completion fills missing order buyer details from the subscription's Checkout
Session or PaymentIntent, without blocking fulfillment on enrichment errors.
Only buyer fields are mirrored to subscription metadata for later invoices.



### Product checkout profiles

`products.checkout_profile` is nullable presentation and data collection configuration;
`lib/checkout-modules` owns its strict versioned grammar and module validation. Product
mutations validate the complete candidate and GUS availability, and profile changes
record `product.checkout_profile.update` in audit metadata. Profile submissions use
`set_payment_order_details` (service role, pending row, quantity checked against the
main snapshot line). Details merge by key; buyer retains E0 fields, phone and quantity
use `{v,value}`, and participants use `{v,people}`. Order details are bounded to 64KiB
for up to 100 participants. Stripe metadata removes personal fields and preserves technical fields and flags.
Quantity is validated against the saved profile before session creation, included in the
client session signature and retained in the main snapshot line. Stripe charges each
whole discounted line once and labels multiple units with `× N`. The profile UI lives
beside checkout components and uses the existing module values. Completion records
`order_details.details_missing` when required profile modules were not collected;
access and payment completion continue normally.

### Guest Checkout to Registered User Flow

1. Guest purchases product → stored in `payment_transactions` with email
2. `guest_purchases` table links email to purchase
3. User later registers with the same email and confirms it
4. `handle_new_user_registration()` claims on confirmed INSERT; `handle_user_email_confirmation()` claims on NULL → confirmed UPDATE
5. Access granted via `user_product_access` table

This pattern allows purchasing before account creation, critical for conversion optimization. Guest payment metadata migrates before the claim attaches transactions to the account. Subscription-created passwordless accounts remain pending; subscription access is deferred by `defer_subscription_access_until_confirmation()` and restored for active/trialing subscriptions on confirmation.

### First User Admin Assignment

- `handle_new_user_registration()` trigger promotes a new registrant only when nobody else exists yet in `auth.users` — i.e. only the very first user of the whole installation. Once that user exists (or has since been removed from `admin_users`), no later registration auto-promotes anyone else.
- Uses an advisory lock to prevent race conditions
- Admin status is a row in `public.admin_users` (checked via `public.is_admin()`), not a `user_metadata` flag; admin status is cached in session for performance
- **Restoring an admin manually** (e.g. the last admin was removed by mistake): insert a row for that user as the service role — `INSERT INTO public.admin_users (user_id) VALUES ('<user-uuid>');` via `docker exec -i supabase_db_sellf psql -U postgres` locally, or the Supabase SQL editor / service-role client in production. There is no self-service UI for this by design.

### Deleting a User

There is no in-app "delete my account" flow. An operator deletes a user from Supabase Auth directly — the dashboard's "Delete user" button, or `auth.admin.deleteUser(id)` from a service-role client — for example to fulfil a GDPR erasure request.

Every table that references `auth.users(id)` falls into one of two buckets (see `supabase/migrations/20260924000000_access_scope_tightening.sql`, "Account deletion" section):

- **Kept, with the reference set to NULL** — financial and legal records that must survive the account: `payment_transactions` (including `refunded_by`), `refund_requests` (including `admin_id`), `product_price_history` (Omnibus Directive price-history compliance), `audit_log` (`user_id` and `performed_by`), `admin_actions`, `issued_licenses` (license issuance history — `seller_id`), `seller_license_keys` (the seller's signing keypair — `seller_id`), and `subscriptions` (`user_id`, once the subscription has ended — see below). Each of these already stores an independent snapshot (amount, e-mail, product, timestamps), so nulling the account reference loses no financial or audit detail. `consent_logs` has no foreign key at all and is never touched.
- **Removed with the account** — pure per-account data: `profiles`, `user_product_access`, `video_progress`, `admin_users` (and anything that cascades from it, e.g. that admin's `api_keys`), `stripe_customers`, `seller_embed_settings`, `subscription_checkout_fields`.

Two tables needed a product decision rather than a mechanical "keep vs remove" call:

- **`subscriptions.user_id`** blocks deletion only while Stripe is currently charging the account, or about to — a `BEFORE DELETE` trigger on `auth.users` (`prevent_delete_user_with_active_subscription()`, mirroring how `handle_new_user_registration()` is wired to `auth.users`) raises an exception when the user has a subscription in `trialing`, `active`, `past_due`, or `incomplete`. Those are the statuses where Stripe's own lifecycle (docs.stripe.com/billing/subscriptions/overview) is currently billing or about to bill the customer; `unpaid`, `canceled`, `incomplete_expired`, and `paused` are not blocking because Stripe has already stopped (or never started) attempting to collect. Once a subscription reaches a non-blocking status, the row is kept with `user_id` set to `NULL`, like the other financial tables above. The DELETE call itself gets back a generic `"Database error deleting user"` (500) — GoTrue does not forward the trigger's message to the API response — the specific reason ("an active Stripe subscription exists…") is only visible in the Postgres/GoTrue server logs.
- **`seller_license_keys.seller_id`** is kept (`NULL`ed) rather than cascaded, so a deleted seller's buyers can keep verifying licenses issued before the deletion. A license token carries no seller claim (`src/lib/license-keys/format.ts`) — the buyer's verifier is handed the seller id once, out of band, at issuance — so nulling the live `seller_id` FK alone would silently break every already-issued license's lookup. Both `seller_license_keys` and `issued_licenses` carry a second column, `original_seller_id` (plain UUID, no foreign key, stamped once at insert by `stamp_original_seller_id()` and also set explicitly by `storeSellerKey()`/`issueLicense()`), which is what `GET /api/licenses/jwks?seller=<id>` (via `seller_license_public_keys()`) and the CRL/revocation lookup (`GET /api/licenses/revoked`, via `seller_revoked_orders()`) actually filter on — so verification and revocation keep working by the same seller id the buyer already has, regardless of what happens to the seller's account afterwards. New issuance still requires a live seller, obviously.

### Outbound webhook delivery

`WebhookService.trigger()` persists one `webhook_logs` delivery per
order/event/endpoint before HTTP dispatch. `purchase.completed` uses the PI (or
CS for orders without a PI), or the transaction UUID for offline orders; `invoice.paid` uses `invoice.stripeInvoiceId`.
The queue row UUID is the top-level payload `id` and `X-Sellf-Delivery-Id` header.
Automatic and manual retries reuse that ID. Endpoint URL changes stamp `url_changed_at` and close older scheduled deliveries. `webhook_delivery_target` resolves the current eligible destination immediately before dispatch; queued business events retain their original creation date. Manual retry operations require an admin panel session and return 409 for earlier destinations. Receivers must **deduplicate on this
id** and verify the existing signature against the raw body. Delivery is at least
once; an accepted request can be retried after an interrupted sender.

`payment_transactions.fulfillment_pending` defaults to false, so existing and
directly inserted completed orders count as fulfilled. Payment completion sets it
to true atomically; successful license issuance and durable delivery preparation
clear it independently of access granting.
All paid-order completion paths resume unfinished fulfillment. Invoice retries
also recover missing access and delivery. Endpoint customization cannot replace
or remove the envelope `id`. The retry worker leases rows through the existing
queue; interrupted attempts remain due after the lease expires.

Rotating an outbound secret uses `POST /api/v1/webhooks/:id/rotate-secret`
(admin session or `webhooks:write` API key). `rotate_webhook_secret()` replaces it
and records a secret-free audit entry atomically. Rotated secrets use the
`enc:v1:` AES-256-GCM storage format in `webhook_endpoints.secret`; the dispatcher
also accepts existing plaintext secrets. Only the rotation response returns the
new plaintext value; subsequent API reads return an empty `secret`. There is no
grace period. Receivers must update their verification secret immediately.

### Affiliates

Phase 1 attributes one-time paid orders through existing coupon redemptions, without
checkout metadata changes. The affiliate tables are `affiliate_programs`,
`affiliate_program_versions`, `affiliate_memberships`, `affiliate_membership_events`,
`affiliate_rules`, `affiliate_coupon_bindings`, `affiliate_commissions`,
`affiliate_ledger`, `affiliate_payouts`, `affiliate_payout_allocations`, `affiliate_work`,
`affiliate_cocreator_rules` and `affiliate_creator_terms`. Program versions and membership events preserve accounting history;
the ledger and commission snapshots are immutable. Never use audit-log retention as
an accounting source. Affiliate projections exclude buyer data.

Redemption/payment triggers enqueue `sync(payment_id)` transactionally. The worker
(`admin-panel/src/lib/affiliates/sync/worker.ts`) claims leases and applies generations
through service-only RPCs. Configure a separate minute cron with `CRON_SECRET`:

```cron
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$SELLF_URL/api/cron?job=affiliate-sync" > /dev/null
```

StackPilot deployment does not install this schedule. See the EN/PL operator guide
in `docs-site/src/content/docs/configuration.md`. Admin commission processing warns
when pending work is overdue by more than 15 minutes and offers reason-required, audited retry
for failed work through `affiliate_work_retry`; the actor always comes from the session.
Missing net snapshots must be repaired before retry. Never manually edit queue generations.

**Co-creator share (11.1, W220).** Besides coupon commissions (`kind='referral'`), the seller can give one
person a fixed share of a one-time product (`affiliate_cocreator_rules`, append-only revisions per product,
`member_id NULL` = removed; commissions with `kind='cocreator'`, `cocreator_rule_id`, no rule/binding).
Rules: the share is ADDED to a partner commission on the same line (also for the same person: 20% + 10% = 30%);
percent of the line net or a fixed amount (capped at the net); subscriptions never; the rule in force at the
checkout session time decides, so assignments never apply to earlier purchases; refunds and disputes reverse it
through the same correction loop. The person needs an account (assignment by e-mail via
`affiliate_cocreator_set`); a person who never applied gets a membership with `is_partner=false` (no partner
terms, cannot own coupons; applying later upgrades the same row to `is_partner=true, status='pending'` for the seller to
approve; co-creator shares keep accruing while pending, payouts wait for approval). Payouts include co-creator entries only after
the person accepts the separate creator terms (`affiliate_creator_terms`, newest row current;
`affiliate_creator_accept`, stored as `creator_terms_version/creator_accepted_at`); positive partner entries keep needing an
enabled program, while deductions from already-paid commissions always count. One rule
(`affiliate_entry_eligible`) decides entries for preview, reservation and CSV export (`affiliate_payout_exportable`). Paid line inserts of a co-creator product enqueue `affiliate_work`
(`affiliate_cocreator_candidate`); unpaid orders are queued by their later status change. Panel: product "Sales and
settlement" (co-creator), Affiliate program (creator terms), Partner earnings `/my-affiliate` (acceptance). API: `/api/v1/products/{id}/cocreator`.
`commission.*` webhooks carry `commission.kind`. Migration `20261118000000_release_2026_12_0.sql`.

Lock order: payment IDs ascending → member/currency advisory lock → commission/payout.
Triggers enqueue under the payment lock without taking the member lock. Shared SQL
preview/aggregate rules govern reservation and portal balances. The server resolves the
current configured Stripe key mode and passes it to the service-only SQL functions; only
matching commissions enter balances, reservations and CSV. Each payout retains its mode,
including after an instance mode change. Test and live reservations remain independent. Unlimited-refund snapshots have no payout release path,
including through manual adjustments. CSV is a private same-origin download with audit;
it never marks a payout paid. Mark-paid requires external bank/document references.

### License Tier Registry

A small set of admin-panel features are gated by a license tier (`free`, `registered`, `pro`, `business`). The registry lives in `admin-panel/src/lib/license/features.ts` and the resolver in `admin-panel/src/lib/license/resolve.ts`. Currently gated:

- `csv-export` — payment CSV export (`registered+`)
- `api-keys` — creating an API key, `POST /api/v1/api-keys` (`registered+`; existing keys keep working)
- `webhooks` — creating a webhook endpoint, `POST /api/v1/webhooks` (`registered+`; existing endpoints keep firing)
- `watermark-removal` — hides the "Powered by Sellf" badge on checkout / product pages (`pro+`)
- `theme-customization` — saving custom themes (`pro+`)
- `api-key-scopes` — broader API key scopes (`pro+`)
- `webhook-product-scoping` / `webhook-payload-customization` — advanced webhook config (`pro+`)
- `license-key-issuance` / `license-revoked-webhook` — sell licensed products (`pro+`)

Resolution is DB-first (`license_keys` table) with env fallback (`SELLF_LICENSE_KEY`).

### Participants added after payment ("add later")

A product whose checkout profile has `participants` with `required: true` and `allow_later: true` lets the buyer
pay with an empty list. The paid order then awaits participants (`order_awaits_participants`). Cron
`participants-reminders` (every 15 min) mails the buyer at most twice (`mail_kind=participants_needed`): 24 h after purchase
(`participants_mail_sent_at`) and, for products with an event session, 2 days before it (`participants_reminder2_sent_at`;
it supersedes a pending first reminder; dateless products get only the first), via `list_participants_reminders_due`,
with a signed link `/{locale}/order/:id/participants?token=` (`lib/orders/participants-token.ts`, 180 days; the
signed-in owner needs no token). `POST /api/orders/participants` validates like checkout and calls
`submit_order_participants`, which stores the list once and commits `order.participants_updated` to `business_events`
in the same transaction. Sellers see waiting orders in the payments page panel (`list_orders_missing_participants`).

### Temporal Access Control

Products can have:
- `available_from`, `available_until`: Publication windows
- `auto_grant_duration_days`: Default duration for granted access

User access can have:
- `access_expires_at`: Individual expiration
- `access_duration_days`: Track access duration

All enforced at database level in RLS policies and access check functions.

`payment_transactions.access_terms` records each buyer/product grant's own start and end,
independently of the combined `user_product_access` deadline. `record_order_access_term`
captures successful grants, including add-on overrides and bundle components. Refunds use
`revoke_order_product_access` to retain the latest valid remaining period; active subscriptions
keep their subscription-managed open access. Order and dispute snapshots also retain the grant
version and dates needed to reconcile a later dispute outcome after a refund while preserving
subsequent manual changes. `user_product_access.independent_access` retains the deadline of
manual and order-independent grants. New free extensions retain only their added duration, anchored at the free grant date, without inheriting a paid period. No-op placement transfers record no term and are not remaining access sources. On payment, settle_transfer_product_access grants missing buyer/product terms through the existing grant primitives; transfer_payment context preserves terms already granted on placement. Legacy manual/free rows, and unknown rows without a current subscription/transfer owner, conservatively retain the entire existing deadline as independent access. Legacy placement transfers whose original effect is no longer identifiable retain conservative backfilled terms. Unpaid legacy transfers contribute terms only when the access row belongs to that transfer or its last grant is at or after placement; older unlinked access is not a placement grant. The access trigger captures manual changes through
`mutate_access` for panel/API operations, including unlimited access. Refund reconciliation uses
those independent periods alongside remaining order periods; repeating a refund cannot shorten
a later manual grant. Cancelling placement-access transfers and refunding subscription invoices
use the same reconciliation instead of deleting a shared access row. Retained subscription access
is detached from the refunded subscription. Dispute rows are locked before access rows.
The 11.1 migration backfills missing legacy order terms from known access deadlines, including
claimed guest purchases and bundle components. Access owned by another placement transfer or
a subscription is excluded; the current product default cannot disprove historical purchase terms. Historical contributions to a combined deadline
cannot be split, so a matching legacy order conservatively retains the whole known deadline.
Orders without a matching row use the date/duration fallback in EN/PL `custom-checkout.md`.
Grant wrappers preserve the requested unlimited independent grant in a scoped `sellf.independent_permanent` context; finite grants that add no days to permanent paid access create no extra period. New independent grants store their own grantedAt, so later paid grants cannot move the component-period start. Order terms also capture actually granted bundle-add-on components, and revocation includes saved buyer/product keys or transfer-owned rows. Reopening a cancelled transfer clears obsolete terms before its new paid grant.

### Login Wall (content gating snippet)

A per-product, copy-pasteable snippet sellers can paste on **their own pages** to
gate content behind a Sellf sign-in + active-access check. The snippet does not
verify the user against the page's server — the seller's page can remain a
plain static page.

**This is a UX-level gate, not a server-enforced access control.** The check that
decides whether the page's content shows or hides runs entirely in the visitor's
browser (presence of `_sf_token` in the URL fragment); there is no server-side
call that re-confirms the token before the page renders, so a visitor who edits
the page's own script/DOM can bypass it. That's an accepted trade-off for a
plain static page with no backend of its own. **Gating real content or actions —
anything where a bypass would matter — needs server-side verification instead:**
use Element gating's `POST /api/loginwall/verify` (documented below — or
`SellfGate.verify()` from a page that already has the gate snippet), which
re-reads live access on the Sellf server for every call. Do not reach for the
whole-page Login Wall when that's the requirement.

**Flow (one round trip per visit):**

1. Visitor hits `cust.example/some-page` (snippet in `<head>`).
2. Inline `<script>` redirects to `/loginwall/protect?id=<product-uuid>&redirect=<page-url>`.
3. `/loginwall/protect` (a Sellf route) checks the redirect host against the seller's
   embed allowlist (`seller_embed_settings.allowed_embed_origins`, with
   `SELLF_EMBED_ALLOWED_ORIGINS` as env fallback — the same allowlist the embed
   checkout uses), then checks the session: unauth → `/login?redirect_to=…`,
   signed-in without access → `/p/<slug>`, signed-in with access → 307 back to the page
   with the token appended to the URL **fragment** as `#_sf_token=<HMAC>`. Fragments
   are never sent in `Referer` headers and never reach server logs, so the token
   does not leak to third-party assets (fonts, analytics, embeds) that load during
   the seller page's initial render.
4. The deferred loader at `/api/loginwall/login.js` runs after the inline script,
   reads the token from `location.hash`, marks the page as visited
   (`window._SF_LW_<hash> = true` so the inline fallback no-ops), and strips the token
   from the URL via `history.replaceState` (preserving any unrelated fragment the
   seller's page already had).

**Pieces:**

- Pure crypto: `src/lib/loginwall/token.ts` — `signLoginwallToken` (HMAC-SHA256, no DB, no env). There is
  no corresponding server-side verify for this v1 token — see the UX-only caveat above; the gate token
  (v2, multi-product) has its own `signGateToken`/`verifyGateToken` pair for the flow that does verify.
- Snippet builder: `src/lib/loginwall/snippet.ts` — `buildLoginwallSnippet` (HTML the seller pastes) and `buildLoginwallScript` (the JS served at `/api/loginwall/login.js`). Per-product variable hash so the global flag name doesn't collide across products.
- Redirect allowlist: reuses `loadAllowedOriginsForProduct` from `src/lib/embed/checkout-embed.ts` (shared with the embed checkout flow). Sellers register origins in `public.seller_embed_settings.allowed_embed_origins`; the `SELLF_EMBED_ALLOWED_ORIGINS` env var is the fallback for solo deployments.
- Routes: `src/app/[locale]/loginwall/protect/route.ts` and `src/app/api/loginwall/login.js/route.ts`.
- Admin UI: `LoginwallSnippetModal` + the "Generate login wall snippet" action in `ProductsTable`.

**Env:** `LOGINWALL_SECRET` (HMAC key, 32 random bytes hex). Rotating it
invalidates every in-flight token immediately; the next visit just goes through
`/loginwall/protect` again and gets a fresh one.

### License keys (sell licensed digital products)

Sellers can issue ECDSA-signed license tokens to buyers on purchase, verified
**offline** with the seller's public key (no callback at verify time). Distinct
from `src/lib/license/verify.ts`, which licenses Sellf-the-product itself.

**Flow:** a seller turns on "Issue a license key on purchase" per product
(Settings → System holds their keypair; products carry `issue_license_on_purchase`,
`license_tier`, `license_duration_days`). On a completed Stripe purchase the webhook
calls `issueLicense`, which signs a token (`payloadB64url.sigB64url`, claims
`{v,kid,product,email,order,tier,iat,exp}`) and records it in `issued_licenses`
(idempotent per order). The token rides on the `purchase.completed` webhook payload
(`licenses[]`) and on `license.issued` (`licenseKey`) for delivery. Buyers verify it against
the seller's public keys from `GET /api/licenses/jwks?seller=<id>`.

**Planned key change:** generating or uploading a new key retires the previous one
(`is_active = false`) instead of hiding it. `storeSellerKey` encrypts the private key first, then
calls the service-role-only `replace_seller_license_key()` RPC, which takes a per-seller advisory
lock and retires the old key + saves the new one in one transaction (a failed save keeps the old
key signing; concurrent changes end with exactly one active key). JWKS lists the active key first,
then every retired key, so licenses signed before the change keep verifying offline; only the
active key signs. Each JWKS entry is a standard EC P-256 JWK (`kty`, `crv`, `x`, `y`, `kid`,
`alg: ES256`, `use: sig`) plus `pem` (same key, SPKI PEM — used by `sdk.ts` and the docs' verifiers)
and `status` (`active` | `retired`). The token itself is not a JWS (DER signature over the base64url
payload), so JOSE JWT verifiers do not apply. Cancelling a leaked key (and re-signing live
licenses) is not built yet — a retired key still verifies.

**Custody (both supported):** `managed` — Sellf generates the keypair; `byok` — the
seller uploads their own private key. Private keys are encrypted at rest with
`APP_ENCRYPTION_KEY` (same mechanism as Stripe secrets) and never leave the service
role; the public-keys endpoint reads only public material via a `SECURITY DEFINER`
function. Issuance failures leave fulfillment unfinished and request another attempt.

**Pieces:** `src/lib/license-keys/{format,keys,issue,sdk}.ts`, `src/app/api/licenses/jwks/route.ts`,
`src/lib/actions/license-config.ts`, `src/components/ProductFormModal/sections/LicenseSection.tsx` +
`src/components/settings/LicenseKeysSettings.tsx`, migration `20260529000000_license_keys.sql`.
`verifySellfLicense` (`sdk.ts`) is the reference offline verifier sellers can copy.

**Revocation:** licenses verify offline, so a refunded/abused token would work until
expiry. Revocation happens **automatically** on full refund or order cancellation (a transaction
status trigger covers admin actions, API and Stripe webhooks), chargeback, and **subscription end**.
`license_order_references` resolves the transaction UUID, PaymentIntent, session and invoice IDs
without changing signed claims. All licenses of the order, including bumps and bundle components,
are revoked together; partial refunds keep them active. The issuance trigger serializes with the
transaction and records delayed fulfillment as already revoked. Free grants retain their
`free_<user>_<product>` reference and have no payment transaction. On **subscription end**
(`customer.subscription.deleted` revokes the licenses of the subscription's invoices; a cancellation
at period end keeps them valid until then; a subscription ending `unpaid`/`incomplete_expired` revokes them as `expired`) and **manually** via `DELETE /api/admin/licenses/:id`.
All flip `revoked_at` and record `issued_licenses.revocation_reason` (`refund` / `manual` /
`subscription_cancelled` / `expired`; dispute ownership reports `dispute`), sent as `revocationReason` on
`license.revoked`; `license.*` also carry the Sellf `orderId`/`orderNumber`. Two surfaces then turn the token off:

- **CRL (k-anonymity range query)** — `GET /api/licenses/revoked?seller=<id>&prefix=<hex>`.
  The consumer computes `SHA-256(order)`, sends a short hex **prefix** (4 chars) of that hash,
  and gets back only the revoked hashes in that bucket (via the `seller_revoked_orders(uuid,text)`
  SECURITY DEFINER RPC — **service-role only**, with an internal hex guard so a `%`/`_` can't
  widen the bucket). No full-dump mode, so the revocation count can't be scraped and the server
  never sees the full hash. Never exposes tokens/PII. Consumer side lives in the unified
  ReplyStack/PostStack repo (`src/lib/license/revocation.ts` + `gate.ts`).
- **`license.revoked` / `license.restored` webhooks** — a license status trigger records both
  events in `business_events` with the same transaction as the license update. The worker
  projects metadata through `license-revoke-webhook-payload.ts`; signed tokens never enter
  the event payload. Subscription and dispatch both require the existing Pro
  `license-revoked-webhook` feature through `EVENT_FEATURE_REQUIREMENTS`.
- **Dispute restoration** — `payment_disputes.revoked_license_ids` records the licenses changed
  by the dispute. `issued_licenses.revoked_by_dispute_id` identifies the current revocation
  owner. `apply_payment_dispute` clears only its own revocations after won, atomically with
  access; manual and refund decisions clear ownership even when already revoked. The manual
  revoke RPC records the seller's intent and audit in the same transaction. Older untracked
  revocations remain revoked. The CRL is uncached; consumers refresh their bucket on a status
  notification and verify the original token signature and expiry. CRL order-level manual
  revocations also prevent a dispute from unblocking another license on the same order.

### Generated legal documents (Terms of Service, Privacy Policy)

`POST /api/legal/generate` calls the external legal-engine service and stores the rendered
HTML in the `legal` Storage bucket via `publishSnapshot` (`src/lib/legal/storage.ts`), same as
before. What changed: the bucket is **private**, and `shop_config.terms_of_service_url` /
`privacy_policy_url` are set to `/legal/terms` / `/legal/privacy` — a Sellf page, never the
storage object's own URL.

**Why not link storage directly:** Supabase Storage serves `text/html` objects as `text/plain`
(confirmed in `storage-api`'s renderer, cloud and self-hosted alike — see the B10 audit), so a
buyer clicking "Terms" would see raw markup (`<h2>`, `<li>`, …) as literal text instead of a
document. On Coolify-style installs the stored `SUPABASE_URL` is also an internal address
(`http://kong:8000/...`) the buyer's browser can never reach.

**The fix:** `/legal/[type]/page.tsx` reads the stored object with the **service-role** client
(fixes the internal-URL problem), parses it with `hast-util-from-html`, sanitizes it against a
narrow allowlist (`LEGAL_SCHEMA` in `src/lib/legal/sanitize-legal-html.ts` — derived from the
tags/attributes the legal-engine is actually known to emit: headings, lists incl. `ol[start]`,
tables, links, `pre/code`; no `id`/`class`/`style`/`title` on anything), and renders it with
`hast-util-to-jsx-runtime` (`src/components/legal/LegalDocument.tsx`) — never
`dangerouslySetInnerHTML`. The sanitizing step matters because this document now renders on the
admin panel's own origin, where the session cookie is `httpOnly: false`.

Already-published documents do not need to be regenerated: the migration that ships this
(`supabase/migrations/20260924000000_access_scope_tightening.sql`) only rewrites the stored
`shop_config` URL (matched by our own bucket's storage path, so an admin-typed external URL is
left untouched) and flips `storage.buckets.public` to `false` for `legal`.

`/polityka-prywatnosci` redirects to `/privacy` — the legal-engine terms template hardcodes a
link to that path, which Sellf never had.

### Element gating (per-element content + features)

Where the login wall gates a whole page, **element gating** lets a seller gate
individual elements on their own page and show different content per visitor
state — buyer, signed-in non-buyer, and guest. It shares the login-wall token
mechanism (same `LOGINWALL_SECRET`, same fragment handoff, same embed allowlist).

**Flow:** the seller pastes the gating snippet (Products menu → "Generate gating
snippet"). On load it sends the visitor through `/loginwall/gate?products=…` which —
unlike the whole-page wall — never bounces; it always returns to the page with a
signed multi-product state token in the URL fragment. The runtime at
`/api/loginwall/gate.js` reads the token, resolves each gated element, and strips
the token from the URL.

**Markup contract** (per gated block): `[data-sellf-product="<slug>"]` wrapping any
of `[data-has-access]`, `[data-no-access]`, `[data-no-session]`; the runtime keeps
the branch matching the visitor's state and removes the others (CSS hides everything
until resolved to avoid a flash). `[data-sellf-feature="<slug>"]` controls are enabled
only for owners. For an action that runs on a backend, gate it on
`SellfGate.verify(slug)` (POST to `/api/loginwall/verify?product=<slug>`, the slug
URL-encoded and repeated in the body): the token authenticates identity for the
products listed in its `products` request (any other slug is denied) and the server
**re-reads live access** (`user_product_access`), so a revoked or expired grant is
denied immediately rather than after the token TTL. Display and in-browser features
resolve client-side from the token and are best-effort.

The `?product=` query param exists so the browser's CORS preflight (`OPTIONS`) can
check the *right* product's seller allowlist before the actual `POST` — without it,
the preflight had no way to know which allowlist applied and had to accept any
well-formed origin (the real access check still happened on `POST`, which always
scoped CORS correctly, so this was a preflight-only gap, not a way to read another
seller's data). Sellers never touch this: the pasted snippet (`buildGateSnippet`,
the `<script src=".../api/loginwall/gate.js?...">` tag) is unchanged — the query
param is added by the runtime `gate.js` serves (`buildGateScript`), so it updates
automatically the next time a customer page loads. A direct browser call to
`/api/loginwall/verify` that does not go through `SellfGate.verify()` must add `?product=<slug>`
itself or its preflight will not reflect the origin. Server-to-server calls (no
`Origin` header, see below) are unaffected either way — CORS preflights only happen
from a browser.

**Server-side verification pattern** (for real back-end actions): `SellfGate.verify()`
returns a `Promise<boolean>` in the browser — the check runs on the Sellf server, but
the result lands back in the browser. For truly sensitive server actions (charging,
file delivery, data mutations), the seller's backend should independently call
`POST /api/loginwall/verify` server-to-server with the token forwarded from the client.
CORS does not apply to server-to-server calls (no `Origin` header), so the request
goes through normally and returns `{ access: true/false }`. Gate tokens have a 30-minute
TTL and are **not** single-use — for one-time operations add an idempotency key.

Pattern for the seller's backend:
```
// Browser: after verify() passes, forward the token
fetch("/your-endpoint", {
  method: "POST",
  headers: { "Authorization": "Bearer " + SellfGate.token },
});

// Seller's Node.js backend:
const r = await fetch("https://YOUR_SELLF/api/loginwall/verify", {
  method: "POST",
  headers: { "Content-Type": "application/json", "Authorization": req.headers["authorization"] },
  body: JSON.stringify({ product: "slug" }),
});
const { access } = await r.json();
if (!access) return res.status(403).end();
```

This pattern works identically from PHP (`wp_remote_post`), Python (`requests.post`), or
any HTTP client. The GateSnippetModal ("Generate gating snippet") includes a live
expandable "Advanced" section with ready-to-paste examples for Node.js, PHP/WordPress,
Python (Flask + Django), and cURL.

**Pieces:**

- Token: `src/lib/loginwall/token.ts` — `signGateToken`/`verifyGateToken`/`parseGatePayload` (v2, multi-product + auth flag) alongside the v1 login-wall token.
- Shared request helpers: `src/lib/loginwall/request.ts` (redirect parsing, origin, allowlist) — used by both `protect` and `gate`.
- Snippet + runtime builders: `src/lib/loginwall/gate-snippet.ts`.
- Routes: `src/app/[locale]/loginwall/gate/route.ts`, `src/app/api/loginwall/gate.js/route.ts`, `src/app/api/loginwall/verify/route.ts`.
- Admin UI: `GateSnippetModal` + the "Generate gating snippet" product action.
- Examples: `public/gate-examples/index.html` (self-contained interactive demo of all states/features) and `public/gate-examples/live-integration.html` (deploy-ready snippet + markup reference).

### Purchase attribution (where purchases came from)

Every order stores an **immutable source snapshot** (`public.purchase_attribution`, one row per
transaction, plus `kind='free'` rows for free grants). Rules:
no cookie consent → source only from the URL that opened the checkout; analytics consent → first
and last touch kept by the collector in the seller's own `localStorage`; ad click ids only with
marketing consent, erased after `attribution_settings.click_id_retention_days` (default 30);
partner coupons are the `affiliate` channel; small groups are never merged.

**Flow:** the collector (`src/lib/attribution/collect.ts`, one implementation serialized into the
embed loader and `gate.js` via `browser-script.ts`, used directly by React checkout forms via
`browser.ts`) sends `attribution` with every checkout request → the route normalizes it
(`normalize.ts`: untrusted labels, field-by-field validation, device from User-Agent, country from
`cf-ipcountry`) and stores it in `checkout_attribution` under every checkout reference
(`store.ts`: Stripe session / intent / subscription id and `sf_attr_ref` in Stripe + order
metadata; guest free signups under `free:<slug>:<HMAC-SHA256(APP_ENCRYPTION_KEY, email)>`) → the AFTER trigger
`snapshot_purchase_attribution` on `payment_transactions` copies it once when the order becomes a
purchase (completed / awaiting_payment / …), classifies the channel with
`classify_attribution_channel` (seller rules in `attribution_channel_rules`) and the row can then
only lose its click id (retention) or FK references (deletions). Attribution never blocks a payment
(fail-safe in TS and an EXCEPTION block in the trigger). Renewals copy the first checkout's source.

**Read paths (agents):** `GET /api/v1/analytics/attribution` (`analytics:read`, aggregates only,
major units, net of refunds; `days|from,to`, `touch`, `group_by`, `product_id`) backed by the RPC
`get_attribution_report`; `GET /api/v1/payments?embed=attribution` (`payments:read`, per order);
MCP tools `get_purchase_attribution` and `list_payments` (`embed=attribution`), generated from those routes;
`purchase.completed.attribution` webhook field (never the click id); admin "Source" box in payment
details (`AttributionSection`) and **Settings → Purchase sources** (`AttributionSettings`,
RPC `save_attribution_config`, audited).

Example — "where did the purchases of the last 3 days come from?":

```bash
curl -H "X-API-Key: $KEY" "$SELLF/api/v1/analytics/attribution?days=3"
# → rows: channel / source / medium / campaign / content / currency / orders / net …
```

Docs: `docs-site/src/content/docs/purchase-attribution.md` (+ `pl/`).

### Telemetry (anonymous usage stats)

Sellf phones home with **anonymous, opt-out** usage telemetry (model: n8n's
`N8N_DIAGNOSTICS_ENABLED`). It exists so the project can see feature adoption and
runtime mix. **Disclosure-only, never PII.**

**Trigger:** the Next.js `src/instrumentation.ts` `register()` hook calls
`startTelemetry()` on boot (which prints the one-line console notice), then an
hourly in-process `setInterval` (`scheduler.ts`, mirrors `supabase/keep-alive.ts`)
wakes the cycle. The real cadence gate is the DB, not the timer: `runTelemetryCycle`
(`send.ts`) does an atomic **claim → collect → post → confirm**. `telemetry_claim_send`
(a single `UPDATE … RETURNING` on the `telemetry_state` singleton) returns a row only
when the ~20h send window has elapsed AND the 1h retry lease is free, so concurrent
ticks/restarts can never double-send; `telemetry_confirm_send` stamps `last_sent_at`
on success. Only arms when `NODE_ENV=production`, telemetry is enabled, and the
deployment host is public (skips localhost / private / dotless hosts).

**Metrics RPC:** `get_telemetry_metrics()` — one round-trip, `SECURITY DEFINER`,
`service_role`-only, `count(*)` aggregates only (products/users/transactions/etc.).
It **never** sums amounts and never selects emails or customer rows. Counts are
clamped client-side and capped at the receiver.

**Opt-out: ENV-ONLY — there is NO UI toggle and NO banner.** Set
`SELLF_TELEMETRY_DISABLED=true` or `SELLF_TELEMETRY_ENABLED=false`
(`config.ts → isTelemetryEnabled`).

**Anonymity guarantees:** a random per-instance id from `telemetry_state`
(`gen_random_uuid()`, NOT derived from domain/license), license_tier only, coarsened
host facts (CPU/RAM bands, OS, arch, runtime major — `coarsen.ts`). NEVER sends:
emails, customer rows, revenue/amounts, raw domain, license key, or IP. The wire
envelope is validated via `telemetryEnvelopeSchema` (`contract.ts`) and
**self-validated before every send**: the top level and `identity` are `.strict()`, so
no extra/PII top-level or identity field is possible; `deployment` and `metrics` are
curated coarse maps (`deployment` = fixed coarsened keys + a curated `flags` object;
`metrics` = numeric counts only — `z.number()` values, so no string can ride in
metrics). Outbound is SSRF-guarded (https-only host guard + `redirect: 'error'`, 10s
timeout, one retry; never throws).

**Receiver:** `https://telemetry.techskills.academy/v1/ingest` (default), overridable
with `TELEMETRY_URL` (must be https; private/loopback rejected). Reports retained 120
days. Because it is anonymous with no personal data, **no DPA is required**.

**Module layout** (`src/lib/telemetry/`):
- `constants.ts` — project/schema version, default URL, window/lease/poll/boot timings.
- `config.ts` — `isTelemetryEnabled`, `isNonDeploymentHost`, `resolveTelemetryUrl`, `assertSafeOutboundUrl` (SSRF guard).
- `identity.ts` — `readInstanceId`, `claimSend`/`confirmSend` (atomic claim-then-confirm RPC wrappers).
- `coarsen.ts` — pure bucketing of CPU/RAM/version (no I/O).
- `collect.ts` — `collectMetrics` (RPC), `collectDeployment` (coarsened host + DB/env feature flags), `collectLicenseTier`; each fail-safe.
- `contract.ts` — strict zod envelope + `buildEnvelope`.
- `send.ts` — `postTelemetry` (transport) + `runTelemetryCycle` (orchestration).
- `scheduler.ts` — idempotent `startTelemetry`/`stopTelemetry` timers.
- Wired in `admin-panel/src/instrumentation.ts` (MUST live under `src/` — with a `src` directory Next.js only loads instrumentation from there, never from the project root; at the root it is silently never compiled/run); DB in `supabase/migrations/20260627120000_telemetry.sql`.
- User-facing disclosure: `README.md` (Telemetry section), `admin-panel/.env.example` (§12), `docs-site/.../telemetry.md`.

### Guided tutorials (driver.js)

Admin screens carry clickable tutorials (store templates, offer page, business cart, events, bank transfer settings, unpaid orders, affiliates, licenses, purchase sources, payments). Registry: `src/lib/tutorials/registry.ts` (id, screen, ordered steps). A step highlights `[data-tour="<target>"]`; its texts are `tutorials.<id>.steps.<key>.{title,body[,bodyAct]}` in `messages/{en,pl}.json`. A screen opts in with `<TutorialTrigger id="…" />` (`auto={false}` or a condition keeps it menu-only until the feature is on); `TutorialProvider` (dashboard layout) starts it once on the user's first visit and stores it in `public.tutorial_progress` (RLS: own rows only, actions in `lib/actions/tutorial-progress.ts`). The "?" button in the header (`TutorialMenu`) replays the tutorials of the open screen and links to the others (`?tutorial=<id>` starts one on demand). A step with `requires` asks for a click until the element it reveals exists. Test servers (`E2E_MODE`) keep first-visit start off unless the `sellf_tutorial_autostart=on` cookie is set (`lib/tutorials/autostart.ts`); a new tutorial needs its registry entry, both locales, the `data-tour` markers (`tests/unit/tutorials/registry.test.ts` checks them) and a `@Jnn` journey.

### Shared Stripe account (instance marker)

Several installations may share one Stripe account, so every Stripe Checkout Session, PaymentIntent,
subscription and refund Sellf creates carries `metadata.sellf_instance` (`stripeInstanceMetadata()` /
`getStripeInstanceId()` in `src/lib/stripe/instance-marker.ts`: SHA-256 of `SELLF_INSTANCE_ID` when set,
else of `telemetry_state.instance_id`, 32 hex). A database copy restored from a dump that can reach the
same Stripe account MUST set its own `SELLF_INSTANCE_ID` before the first start and no aliases. Identity changes
only explicitly: a moved installation whose identifier changed lists its previous markers (or the previous
`SELLF_INSTANCE_ID` / telemetry id) in `SELLF_INSTANCE_ALIASES` (`isOwnStripeMarker`). After the signature
check, `/api/webhooks/stripe` runs `gateEventByInstance` (`instance-gate.ts`): own marker (current or alias) →
always processed; any other marker → 200 skipped without reading the database (a local copy of the order does
NOT make it ours); no marker + one-time payment for a product id absent here, or a pay-link attempt absent
here → 200 skipped; a DB/config error while deciding → 5xx for every event type. Unmatched refunds/disputes read the underlying payment's
marker (`pending-payment.ts`). Our paid event for a deleted product is recorded in `admin_actions`
(`stripe_payment_needs_reconciliation`, `src/lib/stripe/payment-reconciliation.ts`; one row per payment via a
partial unique index, kept by `cleanup_old_admin_actions`), shown in the payments dashboard and acknowledged.
Our paid event for an existing but inactive/archived product is fulfilled (`allow_inactive_product_param` of
the completion RPC = own marker). For an own payment the completion RPC never rejects a charge that no longer
matches the product (promotion ended/price changed, order bump deleted, product currency changed, PWYW minimum
raised) or its saved order: when the charge is not below what is required (or equals the price of an ended
promotion) it completes the order at Stripe's amount, grants as usual and calls `_record_payment_reconciliation`
(reason on the order + the same reconciliation record with the order number; the coupon that can no longer be
counted uses it too). An unexplained underpayment, a PWYW charge below the minimum or another currency is held:
the RPC returns `reconciliation_reason`, the webhook records it without an order (`recordHeldPayment`), grants
nothing and answers 200 (owner decision 29.11, W362: a data state, the seller decides; transient failures and a
failed record write stay 500). A later completion of that payment adds its order to the record
(`_attach_order_to_held_payment`, or `_record_payment_reconciliation` ON CONFLICT DO UPDATE); `charge.refunded` for a
payment with a record and no order answers 200 and a full refund resolves the record (`resolution: 'refunded'`,
hidden from the list) via `resolveRefundedPaymentWithoutOrder`. Unmarked payments keep the old rejections. Any new Stripe create call for a payment object must spread the marker
(guard: `tests/unit/stripe/instance-marker.test.ts`).

### Maintenance mode ("Przerwa w działaniu")

One switch that pauses the shop: storefront/product pages, checkout, embed checkout, login wall and
every request that starts a NEW payment answer `503` (HTML page PL/EN with optional note and expected
end, or JSON `code: "MAINTENANCE"`, always `Retry-After`). The admin panel, sign-in, buyer accounts,
API v1, cron, health, payment return pages and Stripe webhooks keep working, so purchases already
paid complete. Products and settings never change.

**Two sources (like WordPress `.maintenance`), on when either is on, the server source wins:**
- **Server:** the file `<install>/MAINTENANCE` (next to `.env.local`) or `SELLF_MAINTENANCE=true`.
  Path rule shared by the app (`file.ts`) and `upgrade.sh` (`maintenance_file_path`): env
  `SELLF_MAINTENANCE_FILE`, else `.env.local`, else `MAINTENANCE`; relative = relative to the install
  dir; the panel launcher (`api/v1/system/upgrade`) passes the running app's resolved path to the
  updater (`--setenv=SELLF_MAINTENANCE_FILE=`), and upgrade.sh exports it to every app it starts
  (new or restored), so one file holds the shop before the stop and after the start. Read with `fs` only, before any
  database request, so it works while the database is down or an update runs. `scripts/upgrade.sh`
  creates the file (JSON with a random run token) right before stopping PM2 and removes it on every
  exit (EXIT trap) except `migration_state_unknown`, where it is rewritten with that reason and left
  on. It rewrites/removes only while the file holds exactly what this run wrote, so an operator file
  (before or during the run, also token-less JSON) is never touched; a marker an earlier run left
  stays during the rerun and is removed only after the health check passes.
- **Free grants and submissions** are refused where they happen (`lib/maintenance/guard.ts`):
  `grantFreeProductAccess` (new grant without a saved free-grant request; `completesSubmission` for
  a verified lead token), `prepareFreeGrantRequest` (magic link / embed `free_product`), leads and
  waitlist routes. A grant completing a request made before the break, and payment verification
  with `session_id`/`payment_intent`, still work. The database enforces the same rule for the
  public RPC: `grant_free_product_access` (SECURITY DEFINER wrapper; `_impl` is service-role only)
  raises `55000 Down for maintenance` while the database switch is on, unless it completes a saved
  `free_grant_contexts` request of the caller (set by `grant_free_with_context`); a verified lead
  token is recorded as such a request (`prepare_free_grant`, service role) before the grant. The
  server file is invisible to SQL; the app checks it before calling.
- **Database:** singleton `public.maintenance_mode`, switched only through
  `set_maintenance_mode` (service role; change + `audit_log` entry in one transaction). The proxy
  reads it through the anon RPC `get_maintenance_mode` (message/time only while on), cached 5 s on
  `globalThis` and invalidated in-process on change. An unreachable database never switches it on.

**Where:** `src/proxy.ts` (check before the CSP/auth database calls; OPTIONS pass), what is paused in
`src/lib/maintenance/surfaces.ts` (pure path list: add new payment-starting routes there),
`file.ts`, `state.ts`, `response.ts`, `setting.ts`; panel `MaintenanceSettings` (Settings → System),
action `lib/actions/maintenance.ts`, API `GET/PATCH /api/v1/system/maintenance`, migration
`20261118000000_release_2026_12_0.sql`. Docs: `docs-site/.../maintenance.md` (PL/EN).

### Stable Versions & Known Issues

- **Supabase CLI**: 2.109.1 (pinned in `admin-panel/scripts/schema-snapshot.ts`) — use `npx supabase@2.109.1`; set `SUPABASE_BIN` to the pinned binary for schema and historical-upgrade tests. The historical-upgrade test also accepts the release gate's `SUPABASE_CLI_BINARY_OVERRIDE`.

## Troubleshooting

### Database Connection Issues
- Ensure Supabase is running: `npx supabase status`
- Check `supabase/config.toml` for correct ports
- Verify `.env.local` has correct `SUPABASE_URL` and keys

### Magic Link Not Working Locally
- Check Inbucket at http://127.0.0.1:54324 for captured emails
- Verify `additional_redirect_urls` in `supabase/config.toml`
- Check browser console for auth errors

### Access Control Not Working
- Verify product slug matches database
- Check RLS policies in Supabase Studio
- Confirm user has active session
- Look at server logs from the `/api/verify-payment` and webhook handlers

### CORS Issues with Embed Checkout
- Verify `MAIN_DOMAIN` environment variable
- Confirm the seller's domain is in `seller_embed_settings.allowed_embed_origins` or env `SELLF_EMBED_ALLOWED_ORIGINS`
- Inspect the OPTIONS preflight to `/api/embed/checkout-session` in the browser network tab

### Testing Complex Flows (Playwright)
- **Magic Links:** Use `Mailpit` API to capture emails and extract tokens programmatically
- **Consent Banners (vanilla-cookieconsent):** Banners block UI interactions in tests. Use a helper (e.g., `acceptAllCookies`) to inject the consent cookie *before* navigation to bypass the banner
- **Race Conditions:** When testing high-concurrency scenarios (like multiple signups), ensuring DB triggers use transaction-level locks (`pg_advisory_xact_lock`) prevents "tuple concurrently updated" errors
- **Currency conversion (`currency-conversion.spec.ts`, `currency-config.spec.ts`):** the E2E dev server never calls the real frankfurter.dev host. `playwright.config.ts` starts a tiny local fixed-rate server (`scripts/fx-rate-stub-server.mjs`) as an extra `webServer` entry and points the dev server's `ECBProvider` at it via `CURRENCY_ECB_BASE_URL` (see `.env.example`). This keeps the suite deterministic and independent of network/third-party uptime. The override is a test-only seam — `assertCurrencyProviderBaseUrl` (`src/lib/security/startup-assertions.ts`) refuses to boot in production if `CURRENCY_ECB_BASE_URL` is set to anything other than the real host.

## File Structure Context

```
sellf/
├── index.html                     # Main landing page
├── themes/                        # CSS themes (dark.css, light.css)
├── layouts/                       # Layout templates
├── supabase/
│   ├── config.toml                # Supabase local dev config
│   ├── migrations/                # SQL migrations (timestamped)
│   │   ├── 20250101000000_*.sql   # Core schema + RLS
│   │   └── 20250102000000_*.sql   # Payment system
│   └── seed.sql                   # Sample data
└── admin-panel/
    ├── next.config.ts
    └── src/
        ├── app/
        │   ├── [locale]/          # Internationalized routes (en, pl)
        │   │   ├── page.tsx       # Landing page
        │   │   ├── dashboard/     # User dashboard
        │   │   ├── my-products/   # User's purchased products
        │   │   ├── admin/         # Admin-only section
        │   │   │   ├── products/  # Product CRUD
        │   │   │   ├── users/     # User management
        │   │   │   ├── payments/  # Payment tracking
        │   │   │   └── analytics/ # Business metrics
        │   │   ├── p/[slug]/      # Dynamic product pages
        │   │   ├── login/         # Magic link auth
        │   │   └── auth/          # Auth callback handling
        │   └── api/
        │       ├── runtime-config/route.ts   # Client config
        │       ├── create-embedded-checkout/route.ts
        │       ├── verify-payment/route.ts
        │       ├── validate-email/route.ts
        │       ├── embed/                    # External-page embed checkout
        │       ├── webhooks/stripe/route.ts
        │       └── admin/                    # Admin API endpoints
        ├── components/
        │   ├── ui/                # Reusable UI components
        │   ├── DashboardLayout.tsx
        │   ├── LoginForm.tsx
        │   ├── ProductFormModal.tsx
        │   └── ...
        ├── lib/
        │   ├── actions/           # Server actions
        │   ├── api/               # API utilities
        │   ├── payment/           # Payment processing logic
        │   ├── services/          # Business logic
        │   ├── stripe/            # Stripe integration
        │   ├── supabase/          # Supabase clients
        │   │   ├── client.ts      # Browser client
        │   │   ├── server.ts      # Server component client
        │   │   └── middleware.ts  # Middleware client
        │   ├── validations/       # Input validation schemas
        │   ├── rate-limiting.ts
        │   ├── timezone.ts
        │   ├── logger.ts
        │   └── constants.ts
        ├── contexts/              # React contexts
        ├── types/
        │   └── database.ts        # Generated Supabase types
        ├── messages/              # i18n message files
        │   ├── en.json
        │   └── pl.json
        └── middleware.ts          # Next.js middleware (auth + i18n)
```

## Key Dependencies

Next.js 16 (Turbopack), React 19, Zod v4, Stripe SDK v20, next-intl v4,
Supabase (@supabase/ssr + supabase-js), Tailwind CSS v4, Playwright (E2E), Vitest (unit).
Runtime & package manager: **Bun** (use `bun` not `npm`).

## Environment Variables

**Admin Panel** (`.env.local` in `admin-panel/`):
```env
# Supabase
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key

# Stripe
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...

# URLs
SITE_URL=http://localhost:3000
MAIN_DOMAIN=localhost:3000

# Cloudflare Turnstile (CAPTCHA)
NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY=...
CLOUDFLARE_TURNSTILE_SECRET_KEY=...

# Login Wall (HMAC for the content-gating handoff token — see "Login Wall" above)
LOGINWALL_SECRET=  # openssl rand -hex 32

# AES-256-GCM key encrypting every DB-stored secret (Stripe DB-mode key, webhook
# signing secret, license-issuer keys). Production startup refuses to boot without
# a valid one (see startup-assertions.ts).
APP_ENCRYPTION_KEY=  # openssl rand -base64 32

# HMAC binding checkout sessions to their buyer/product. Production startup
# refuses to boot without it (min 16 chars).
CHECKOUT_BINDING_SECRET=  # openssl rand -base64 32
```

Public instance URLs resolve at runtime from `SITE_URL`, then `MAIN_DOMAIN` (HTTPS;
localhost uses HTTP), then non-placeholder legacy `NEXT_PUBLIC_SITE_URL`,
`NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_APP_URL`. Release installs do not need the
`NEXT_PUBLIC_*` URL variables. Set `SITE_URL` to the public origin without a path;
production refuses to boot without a usable configured origin. The resolver rejects
build placeholders. Shared browser redirect checks use `window.location.origin`;
client OTO builders receive `siteUrl` from runtime-config explicitly.

Supabase Auth must separately allow `${SITE_URL}/auth/callback` (or `${SITE_URL}/**`)
in its redirect URL list. Keep the email template mirrors byte-identical: they append
`&token_hash` to `.RedirectTo`; Sellf guarantees an absolute callback with a query.
A service-role key cannot read the hosted Auth redirect allowlist cheaply, so startup
cannot verify that provider-side setting. An incorrect allowlist causes Supabase to
substitute its Site URL and breaks the email. Verify a real delivered email after setup.

## CI/CD & Release Flow

### Creating a release

Releases are manual. CI builds the `sellf-build.tar.gz` artifact automatically.

**Versioning: CalVer `YYYY.M.patch`** (e.g. `2026.3.0`, `2026.3.1`). Year + month of release + patch counter within that month. No semver — Sellf is an end-user product, not a library.

**Bump the version with one command** (repo root or admin-panel): `bun run release:bump 2026.3.0`.
It checks CalVer, that the version is newer than the current one, that a new month starts at `.0`,
that no tag exists and that the files agree, then writes all locations:

| File | Field | Example |
|------|-------|---------|
| `package.json` (root) | `"version"` | `"2026.3.0"` |
| `admin-panel/package.json` | `"version"` | `"2026.3.0"` |
| `docker-compose.yml` | `image` default | `${SELLF_VERSION:-2026.3.0}` |
| `.env.docker.example` | commented `SELLF_VERSION` | `2026.3.0` |
| `README.md` | version badge URL | `version-2026.3.0-blue` |

A new place that carries the version goes into `VERSION_FILES` in `admin-panel/scripts/release-bump.ts`.
The release build fails unless `bun run release:bump --check <tag version>` passes (all files agree,
the version equals the tag and is valid CalVer).

**Release notes** are drafted from Conventional Commit prefixes since the last tag (Sellf merges
local branches without PRs, so there are no PR labels): `bun run release:notes --out /tmp/release-notes.md`.
Sections: Breaking changes (`type!:` or a `BREAKING CHANGE: <what to do>` footer — write one for
every incompatible change; the whole footer is copied, continuation lines and paragraphs included, up
to the next footer such as `Co-Authored-By:`), New features (`feat`), Fixes (`fix`), Performance, Documentation, Tests,
Dependencies (`chore(deps)`), Maintenance. Only the Highlights are written by hand (replace the
marker); `bun run release:notes --check /tmp/release-notes.md` must pass before `gh release create`.

**Before creating a release, always run tests:**

- run admin-panel/scripts/run-stripe-live-e2e.sh before every release

```bash
cd admin-panel
bun tt              # vitest unit tests — MUST pass before every release
```

Then commit, push, and create the release:

```bash
git add -A && git commit -m "chore: bump version to 2026.3.0"
git push

# Create release → CI builds tar.gz and attaches to release
gh release create v2026.3.0 --title "Sellf v2026.3.0" --notes-file /tmp/release-notes.md

# Or trigger build without release tag
gh workflow run build-release.yml -f version=v2026.3.0
```

### Dependabot policy

Libraries and Docker images are grouped monthly; Actions quarterly. Version
updates have a 14-day cooldown (30 days for Bun/npm majors where enabled) and
one open PR per ecosystem. Bun tracks the existing
`admin-panel/bun.lock`; the built-in MCP endpoint shares that dependency tree.
`.github/workflows/dependabot-auto-merge.yml` only classifies and labels PRs:
**safe** (non-major docs-site updates), **ci** (Actions), **release-batch** (shipped
dependencies, Docker and majors), and **security** (takes precedence). All
merging is reviewed. Release-owned PRs
are folded into the release branch with Bun 1.3.14 lockfiles and the full gate.
`build-release.yml` blocks a release while a release-batch/security PR is older than
24 hours. Bun version updates do not provide Dependabot security PRs; the blocking
release audit remains required.

### CI pipeline (`.github/workflows/build-release.yml`)

Triggered by: `release created` event or `workflow_dispatch`.

Steps: `dependabot-gate` → `test` (version files agree with the tag, typecheck, lint, audits, secret scan) and
`migrations` (`lint:migrations --release` against the previous tag, `schema:check`) → `build` (archive and unsigned manifests) and `docker` (image and unsigned manifest).
`sign-build` and `sign-image` sign artifacts in the release environment; separate
`publish-build` and `publish-image` jobs verify and publish them. A failing migration
gate stops both artifacts.

The tar.gz contains: `.next/` (with `standalone/admin-panel/server.js`), `package.json`, `public/`, `supabase/migrations/`, `supabase/templates/`.

**Important:** The standalone output has a nested `admin-panel/` directory inside `.next/standalone/` because the CI builds from `admin-panel/` with a parent `package.json` at repo root. Next.js file tracing detects the parent and creates this nested structure.

### Upgrade runtime release gate

Run `cd admin-panel && bun run test:upgrade-matrix` before releasing changes to
upgrades, deployment images or migration delivery. The suite builds local images,
uses a disposable Supabase project on ports 55321/55322, checks authenticated
API and real UI states, Compose version persistence and external migrations, and
runs the signed updater with real PM2. See `tests/upgrade-matrix/README.md`.
Never point it at the shared development stack. Raw SQL unit tests use
`SUPABASE_DB_CONTAINER`; set it alongside the Supabase URL for isolated test runs.

`SELLF_DEPLOYMENT_RUNTIME` selects deployment instructions; only preflight-ready
standalone PM2 enables in-place upgrades. `SELLF_UPDATE_CHECK_URL` overrides only
notification metadata. Containers and managed hosts require external migrations.
See `docs-site/src/content/docs/ui-upgrades.md` and its Polish version.

### Release signing

Before packaging and signing, the release build runs
`admin-panel/scripts/check-build-artifact.sh` against `.next/server` and every
standalone `.next/server` tree. No placeholder host/key literals are allowlisted in
server artifacts. `node admin-panel/scripts/run-runtime-url-tests.mjs` builds with
CI placeholders and runs production on port 3777 with runtime `SITE_URL`; it verifies
real Mailpit login/free-access emails, Stripe embed return URLs, sitemap and metadata.
It requires an existing local Supabase, the 3777 Auth redirect allowlist, and a test-mode
Stripe key. It never resets the database; fixtures belong only to that test run.
The production E2E solves real ALTCHA challenges because provider=none is fail-closed
in production. The full test runner includes this release regression.

For the updater-1 bridge, releases carry the four legacy assets: `sellf-build.tar.gz`, `sellf-build.tar.gz.sha256` (plain
`sha256sum` output, unsigned, kept for tools that read it), `sellf-build.manifest` and
`sellf-build.manifest.sig`. The manifest is exactly two LF-terminated lines, in this order, with
nothing after the second newline:

```
version=2026.10.0
sha256=<64 lowercase hex: sha256 of sellf-build.tar.gz>
```

Starting with 2026.11.0, CI also publishes `sellf-build.v2.manifest` and its
Ed25519 `.sig`. Its exact format is the two legacy lines above followed by
`min_updater_version=1` and a final LF. The new bootstrap and API prefer V2;
an incomplete/invalid V2 pair never falls back to legacy. The installed script's
public key verifies both formats. `scripts/ci/write-release-manifests.sh` reads
`MIN_UPDATER_VERSION` from `upgrade.sh`: while it is 1, CI retains the signed
two-line legacy manifest because 10.6 rejects additional fields. When the minimum
increases, legacy assets MUST NOT be published (otherwise updater 1 could bypass
the minimum). Never clobber a published bridge release with a higher minimum;
create a new release. A blocked panel shows the Stackpilot recovery command.

`version` is the release tag without its leading `v` (CalVer `YYYY.M.patch`). The `.sig` is a raw
Ed25519 signature over the exact manifest bytes (`openssl pkeyutl -sign -rawin`).
The build writes manifests and uploads the archive separately. `sign-build` downloads only
manifests on a fresh runner with `environment: release`, signs them with the PEM secret
`RELEASE_SIGNING_KEY`, and returns only signatures. It has no checkout or dependency install.
`publish-build` verifies signatures against the public key embedded in `upgrade.sh` (which
must equal `release-signing-key.pub.pem`) and checks the archive checksum before publishing.
Missing keys, invalid versions, or failed verification stop publication. Stable CalVer tags
and explicit `-rc.N` prereleases use the same manifest contract; RCs publish only V2.

- **Trust anchor:** the PEM between `# release-signing-key:start` / `:end` in `upgrade.sh`. The check
  uses the copy in the **already-installed** script, never anything from the download.
  `admin-panel/scripts/release-signing-key.pub.pem` is an auditable mirror; a unit test keeps it
  byte-identical to the embedded key. Rotating the key = ship a release signed with the OLD key
  that contains the NEW public key, then switch the secret.
- **Order in `upgrade.sh`:** download manifest + `.sig` → verify signature → parse manifest (strict
  legacy two-line or V2 three-line format; version must equal the release tag minus its `v`) → compare with the installed version →
  download tarball → sha256 against the manifest → archive entry validation → extract.
- **Installed version:** first line of `<install dir>/version.txt` (written by CI from
  `package.json`, copied on every install/upgrade), falling back to `version` in
  `<install dir>/package.json`. Unreadable → the upgrade is refused.
- **Version rule:** fields compared as numbers (`2026.10.0` > `2026.9.10`); a `v` on the installed
  version is ignored. Older than installed → refused. Equal → reinstalled through the normal install
  path with every check (the admin UI's "Reinstall" button). Newer → installed.
- **No override:** a missing or invalid signature, a malformed manifest, or an older version is
  always refused; there is no environment switch. OpenSSL ≥ 1.1.1 with Ed25519 is required (not
  LibreSSL).
- **Bootstrap:** delegation starts only once updater 2 is installed. Unmodified 10.6 verifies
  the legacy manifest and applies its own steps, even when the archive contains stage 2.
  Its in-place self-copy can also cause trailing shell errors after `done`; prefer updated
  Stackpilot for this first hop. Updater 2 replaces installed scripts atomically.

Verify a release by hand (only `openssl` + `sha256sum` needed):

```bash
V=v2026.10.0   # release tag
for f in sellf-build.tar.gz sellf-build.manifest sellf-build.manifest.sig; do
  curl -fsSLO "https://github.com/jurczykpawel/sellf/releases/download/$V/$f"; done
curl -fsSLO https://raw.githubusercontent.com/jurczykpawel/sellf/main/admin-panel/scripts/release-signing-key.pub.pem
openssl pkeyutl -verify -pubin -inkey release-signing-key.pub.pem -rawin \
  -in sellf-build.manifest -sigfile sellf-build.manifest.sig          # "Signature Verified Successfully"
grep -qx "sha256=$(sha256sum sellf-build.tar.gz | awk '{print $1}')" sellf-build.manifest \
  && echo "sellf-build.tar.gz: OK"                                    # hash matches the signed manifest
grep -x "version=${V#v}" sellf-build.manifest                        # signed version is the tag you asked for
```

### Docker image signing

The `docker` job pushes `ghcr.io/<owner>/sellf` and exposes the pushed image's digest as a job
output. The `latest` tag only moves on a real `release` event (`type=raw,value=latest,enable=${{
github.event_name == 'release' }}`), never on a `workflow_dispatch` re-run of an old tag, and the
same strict version gate as the tarball manifest runs before login/push, so a malformed or
mismatched tag never reaches GHCR.

The Docker job writes `sellf-image.manifest` from the verified pushed digest.
`sign-image` (`needs: [build, docker]`) downloads that manifest on a fresh runner with
`environment: release`, signs it without checkout or dependencies, and returns its signature.
`publish-image` waits for `publish-build`, verifies with the updater's embedded key, and
uploads the manifest and signature to the existing release. The image manifest contains
exactly two LF-terminated lines, nothing after the second newline:

```
version=2026.10.0
image=ghcr.io/jurczykpawel/sellf@sha256:<64 lowercase hex>
```

Line 2 is `image=`, never `sha256=` — that keeps this format disjoint from `sellf-build.manifest`
(line 2 `sha256=`), so a signed tarball manifest can never be replayed as an image manifest or vice
versa. Signing uses OpenSSL Ed25519 over the exact manifest bytes, as for the tarball.
Publication uses `admin-panel/scripts/ci/sign-manifest.sh verify` with the public key
embedded in `upgrade.sh`. The release environment may initially read the repository-level
secret; after environment protection is configured, move it into that environment and
verify an RC before deleting the repository-level copy. No signing job executes repository
scripts or installs dependencies.

If the `docker` job fails, image signing and publication are skipped: the tarball release stays valid for PM2
installs, and a Docker install refuses cleanly for lacking a signed image rather than falling back to
an unsigned one.

Verify a released image by hand:

```bash
V=v2026.10.0
for f in sellf-image.manifest sellf-image.manifest.sig; do
  curl -fsSLO "https://github.com/jurczykpawel/sellf/releases/download/$V/$f"; done
curl -fsSLO https://raw.githubusercontent.com/jurczykpawel/sellf/main/admin-panel/scripts/release-signing-key.pub.pem
openssl pkeyutl -verify -pubin -inkey release-signing-key.pub.pem -rawin \
  -in sellf-image.manifest -sigfile sellf-image.manifest.sig          # "Signature Verified Successfully"
grep -x "version=${V#v}" sellf-image.manifest                        # signed version is the tag you asked for
IMAGE_REF="$(grep '^image=' sellf-image.manifest | cut -d= -f2-)"
docker pull "$IMAGE_REF"                                              # pulls by digest, not by mutable tag
docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$IMAGE_REF"
```

### Deploying to server (stackpilot)

Deploy scripts live in a separate repo: `jurczykpawel/stackpilot`.

```bash
# Fresh install
./local/deploy.sh sellf --ssh=mikrus --domain=example.com

# Update an existing instance (downloads latest GitHub release tarball)
./local/deploy.sh sellf --ssh=mikrus --update --instance=tsa
./local/deploy.sh sellf --ssh=mikrus --update --instance=demo

# Update with local build file (when no release exists yet)
./local/deploy.sh sellf --ssh=mikrus --update --instance=tsa --build-file=~/sellf-build.tar.gz

# Restart only (after .env.local changes, no file update)
./local/deploy.sh sellf --ssh=mikrus --update --instance=tsa --restart
```

Multi-instance: pass `--instance=<name>` so the script targets the right
`/opt/stacks/sellf-<name>/` directory and `pm2 restart sellf-<name>`.

### Server instances

| Instance | Directory | PM2 name | Port |
|----------|-----------|----------|------|
| Production (TSA) | `/opt/stacks/sellf-tsa/` | `sellf-tsa` | 3333 |
| Demo | `/opt/stacks/sellf-demo/` | `sellf-demo` | 3334 |

## Deployment Policy

**CRITICAL**: Deployment to the remote server (e.g., "mikrus") is **RESTRICTED**.
- All development and testing must be performed **LOCALLY**.
- No automatic deployments or manual deployments to remote servers should be initiated by the AI.
- Only the **USER** decides when the application is ready for deployment after verifying all features locally.

## Documentation and File Management

### File Management Guidelines

**IMPORTANT: Avoid creating new .md files unnecessarily!**

When documenting changes or adding information:

1. **Update Existing Files First**: Before creating a new .md file, check if the information belongs in an existing file
2. **Core Documentation Files**:
   - `README.md` - Main project documentation
   - `AGENTS.md` - AI assistant instructions (this file)
   - `docs-site/src/content/docs/` - User-facing docs (Starlight → https://docs.sellf.app); deploy guides, Quick Start, API, configuration
   - `templates/README.md` - Template customization guide
3. **When to Create New Files**:
   - Only when information doesn't fit naturally in core docs
   - When creating a substantial, standalone guide (>1000 words)
   - When documenting a separate, independent feature/module
4. **When NOT to Create New Files**:
   - For small feature explanations (add to README.md)
   - For deployment notes (add to appropriate DEPLOYMENT file)
   - For architecture notes (add to AGENTS.md)
   - For quick tips or FAQs (add to README.md)

**Principle**: Keep documentation lean and consolidated. Less is more!

## Security Checklist for Code Review

When reviewing or writing code, verify:

- [ ] RLS policies exist for all new tables
- [ ] Database functions use `auth.uid()`, not parameters
- [ ] All user inputs are validated and sanitized
- [ ] API endpoints check authentication where needed
- [ ] Rate limiting is enforced on public endpoints
- [ ] Error messages don't expose sensitive data
- [ ] Parameterized queries used (no string concatenation)
- [ ] CORS configured correctly for cross-domain features
- [ ] Secrets never committed to repository
- [ ] Audit logging for admin actions

## Supabase/PostgreSQL Security Rules

**These rules are mandatory.** Every SQL migration and every TypeScript file touching
Supabase must follow them. They exist because past audits found recurring violations.

### SQL Migrations

#### 1. New tables: RLS + explicit policies + least-privilege grants

Every new table MUST have all three. Zero-policy tables with RLS enabled are a time bomb.

```sql
-- CORRECT pattern for a new table:
CREATE TABLE public.my_table (...);
ALTER TABLE public.my_table ENABLE ROW LEVEL SECURITY;

-- Explicit policies (even if service_role-only)
CREATE POLICY "Service role full access" ON public.my_table
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Admin read" ON public.my_table
  FOR SELECT TO authenticated USING ((select public.is_admin()));

-- Explicit grants (NEVER rely on default privileges)
REVOKE ALL ON public.my_table FROM anon, authenticated;
GRANT SELECT ON public.my_table TO authenticated;
GRANT ALL ON public.my_table TO service_role;
```

#### 2. Admin checks in RLS policies: use `(select public.is_admin())`

NEVER use inline `EXISTS (SELECT 1 FROM admin_users ...)` in CREATE POLICY.
The `is_admin()` function is SECURITY DEFINER — it works for anon without granting
access to `admin_users` table. The `(select ...)` wrapper enables Postgres initPlan
caching (evaluated once per statement, not per row).

```sql
-- WRONG:
USING (EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()))

-- CORRECT:
USING ((select public.is_admin()))
```

#### 3. Service role checks in RLS: use `(select auth.role())`

NEVER use `current_setting('role', true)`. It can be manipulated via `SET role` in
direct DB connections. `auth.role()` reads from the JWT which cannot be forged.

```sql
-- WRONG:
USING (current_setting('role', true) = 'service_role')

-- CORRECT:
USING ((select auth.role()) = 'service_role')
```

#### 4. SECURITY DEFINER functions: always SET search_path = ''

Every PL/pgSQL function with SECURITY DEFINER MUST have `SET search_path = ''`
and qualify all table references as `schema.table`.

```sql
CREATE OR REPLACE FUNCTION my_function()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''      -- MANDATORY
AS $$ ... $$;
```

#### 5. Grants: explicit per-table, never blanket

NEVER use `GRANT ALL ON ALL TABLES IN SCHEMA ... TO anon/authenticated`.
Grant the minimum required per table. Use `ALTER DEFAULT PRIVILEGES` sparingly
and only for `service_role`.

```sql
-- WRONG:
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;

-- CORRECT: explicit per-table
GRANT SELECT ON public.products TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_product_access TO authenticated;
GRANT ALL ON public.products TO service_role;
-- Default privileges only for service_role:
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;
```

#### 6. INSERT policies: always validate ownership

NEVER use `WITH CHECK (true)` on public/authenticated INSERT policies.
Always validate that the inserter owns the data they're inserting.

```sql
-- WRONG:
CREATE POLICY "Anyone can insert" ON consent_logs
  FOR INSERT WITH CHECK (true);

-- CORRECT:
CREATE POLICY "Users insert own records" ON consent_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()));
```

#### 7. Third-party functions: REVOKE from anon/authenticated

Any utility function not needed by end users (clone_schema, pg_get_tabledef, etc.)
MUST have execute privileges revoked from anon and authenticated.

```sql
REVOKE EXECUTE ON FUNCTION public.clone_schema FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.clone_schema TO service_role;
```

#### 8. Function/policy ordering in migrations

If a migration defines a function AND policies that reference it, the function
MUST be defined BEFORE the policies. PostgreSQL executes statements sequentially.

### TypeScript / API Routes

#### 9. Admin client: use createAdminClient(), never raw createClient with service key

```typescript
// WRONG:
const supabase = createClient(getSupabaseUrl(), getSupabaseServiceKey());

// CORRECT:
import { createAdminClient } from '@/lib/supabase/admin';
const supabase = createAdminClient();
```

#### 10. Schema validation: validate schema names before creating Supabase clients

Any function that creates a Supabase client with a dynamic schema MUST validate
the schema name with `isValidSellerSchema()`.

#### 11. Rate limiting: use client IP for anonymous users, never shared bucket

```typescript
// WRONG:
const identifier = userId || 'anonymous';

// CORRECT:
const identifier = userId || request.headers.get('x-forwarded-for') || 'unknown';
```

#### 12. External HTTP requests: block redirects for SSRF protection

Any `fetch()` to user-supplied URLs MUST use `redirect: 'error'`.

```typescript
const response = await fetch(webhookUrl, {
  method: 'POST',
  redirect: 'error',  // MANDATORY — prevents redirect-based SSRF
  body: JSON.stringify(payload),
});
```

#### 13. Environment variables: throw on missing, never fallback to dummy values

```typescript
// WRONG:
const key = process.env.SUPABASE_ANON_KEY || 'dummy-key-for-build';

// CORRECT:
const key = process.env.SUPABASE_ANON_KEY;
if (!key) throw new Error('Missing SUPABASE_ANON_KEY');
```

## Core Mandates

**MANDATORY: Before starting any coding task, read `vault/brands/_shared/reference/coding-standards.md` and follow ALL rules defined there.** This includes: zero tolerance for broken things, cleanup after changes, DRY, KISS, SOLID, opportunistic refactoring, think-before-you-code, security-first (OWASP Top 10), and code quality standards.

In addition to the shared coding standards, the following Sellf-specific mandates apply:

- **Proactiveness:** Fulfill the user's request thoroughly. When adding features or fixing bugs, this includes adding tests to ensure quality. Consider all created files, especially tests, to be permanent artifacts unless the user says otherwise.
- **Confirm Ambiguity/Expansion:** Do not take significant actions beyond the clear scope of the request without confirming with the user. If asked *how* to do something, explain first, don't just do it.
- **Explaining Changes:** After completing a code modification or file operation *do not* provide summaries unless asked.
- **Do Not revert changes:** Do not revert changes to the codebase unless asked to do so by the user. Only revert changes made by you if they have resulted in an error or if the user has explicitly asked you to revert the changes.

## Primary Workflows

### Software Engineering Tasks

When requested to perform tasks like fixing bugs, adding features, refactoring, or explaining code, follow this sequence:

1. **Understand & Strategize:** Think about the user's request and the relevant codebase context. When the task involves **complex refactoring, codebase exploration or system-wide analysis**, your **first and primary tool** must be 'codebase_investigator'. Use it to build a comprehensive understanding of the code, its structure, and dependencies. For **simple, targeted searches** (like finding a specific function name, file path, or variable declaration), you should use 'search_file_content' or 'glob' directly.

2. **Plan:** Build a coherent and grounded (based on the understanding in step 1) plan for how you intend to resolve the user's task. If 'codebase_investigator' was used, do not ignore the output of 'codebase_investigator', you must use it as the foundation of your plan. Share an extremely concise yet clear plan with the user if it would help the user understand your thought process. As part of the plan, you should use an iterative development process that includes writing unit tests to verify your changes. Use output logs or debug statements as part of this process to arrive at a solution.

3. **Test First (TDD):** Before writing implementation, write a failing test that defines the expected behavior. Run it - it must fail (RED). This applies to new features, bug fixes, and refactors. For bug fixes, the test reproduces the bug. For features, the test defines the acceptance criteria. See `vault/brands/_shared/reference/coding-standards.md` for the full TDD workflow.

4. **Implement (GREEN):** Write the minimum code to make the test pass. Nothing more. Then refactor if needed while keeping tests green.

5. **Verify (Tests):** Run the full test suite (`bun run test:unit`), not just the new test. Scan ALL output for failures, flaky tests, and warnings. Fix everything.

6. **Verify (Standards):** VERY IMPORTANT: After making ANY code changes, execute the project-specific build, linting and type-checking commands (e.g., `tsc`, `bun run lint`, `bun run build`) to ensure code quality and adherence to standards.
   - **Compilations Check:** ALWAYS run `bun run build` (or equivalent) to verify there are no compilation errors before finishing the task.
   - **Database Changes:** If you modified the database schema (migrations), you MUST regenerate TypeScript types (`npx supabase gen types typescript --local > admin-panel/src/types/database.ts`) and run a build check (`bun run build`) to ensure type safety is maintained.

7. **Finalize:** After all verification passes, consider the task complete. Do not remove or revert any changes or created files (like tests). Await the user's next instruction.

## Operational Mandates

- **Test-Driven Development:** Follow the TDD workflow (RED -> GREEN -> REFACTOR) as defined in `vault/brands/_shared/reference/coding-standards.md`. Tests come BEFORE implementation, not after.
- **Pre-Commit Verification:** Always perform a `git diff` after file modifications to verify that the changes match the intended plan and that no excessive content was accidentally deleted. Additionally, always run the full test suite (`bun run test` or equivalent) and a production build (`bun run build`) before committing changes to ensure no regressions or type errors are introduced.

## Important Notes

- **Local-First Development**: All work is currently focused on local development and testing.
- **Strict Deployment**: No remote deployments (e.g., to "mikrus") are allowed without explicit user instruction after local verification.
- **Production vs Local**: Configuration generation behaves differently (minification, obfuscation).
- **First Run**: First user to register automatically becomes admin.
- **Guest Purchases**: Purchases made before registration are claimed after e-mail confirmation.
- **Rate Limits**: Aggressive rate limiting on public functions; adjust if needed for testing.
- **Caching**: 5-minute TTL on access checks; clear cache when testing access changes.
- **Locales**: Only English (en) and Polish (pl) are configured.
