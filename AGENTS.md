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

How the updater applies these migrations (stage 2, one-transaction batch, failure codes,
release lookup) is in [docs/agents/updater.md](docs/agents/updater.md).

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

Feature reference lives in `docs/agents/` so this file stays under the Claude Code context limit.
**Before you change a feature below, read its file first**: each holds the invariants, data flow and
tests for that area, and code review checks changes against it. When behaviour changes, update that
file in the same commit.

| Touching… | Read first |
|---|---|
| storefront templates, snapshots, `src/lib/storefront-templates/` | [features/storefront-templates.md](docs/agents/features/storefront-templates.md) |
| API v1 operations, OpenAPI spec, MCP endpoint (`src/lib/api/openapi/`, `src/lib/mcp/`) | [features/api-v1-registry-and-mcp.md](docs/agents/features/api-v1-registry-and-mcp.md) |
| order placement, checkout profiles, guest→registered user, participants added after payment | [features/order-placement-and-checkout.md](docs/agents/features/order-placement-and-checkout.md) |
| first admin assignment, deleting a user | [features/users.md](docs/agents/features/users.md) |
| outbound webhook delivery | [features/outbound-webhooks.md](docs/agents/features/outbound-webhooks.md) |
| affiliates (`src/lib/affiliates/`) | [features/affiliates.md](docs/agents/features/affiliates.md) |
| license tier registry, Pro features (`src/lib/license/resolve.ts`, `features.ts`) | [features/license-tiers.md](docs/agents/features/license-tiers.md) |
| temporal (time-limited) access | [features/temporal-access.md](docs/agents/features/temporal-access.md) |
| Login Wall snippet (`src/lib/loginwall/`) | [features/login-wall.md](docs/agents/features/login-wall.md) |
| element gating (per-element content + features) | [features/element-gating.md](docs/agents/features/element-gating.md) |
| license keys for sold products, revocation (`src/lib/license-keys/`, `src/lib/license/`) | [features/license-keys.md](docs/agents/features/license-keys.md) |
| generated Terms of Service / Privacy Policy (`src/lib/legal/`) | [features/legal-documents.md](docs/agents/features/legal-documents.md) |
| purchase attribution (`src/lib/attribution/`) | [features/purchase-attribution.md](docs/agents/features/purchase-attribution.md) |
| telemetry (`src/lib/telemetry/`) | [features/telemetry.md](docs/agents/features/telemetry.md) |
| guided tutorials (driver.js, `src/lib/tutorials/`) | [features/guided-tutorials.md](docs/agents/features/guided-tutorials.md) |
| shared Stripe account, instance marker, payment reconciliation | [features/shared-stripe-account.md](docs/agents/features/shared-stripe-account.md) |
| maintenance mode (`src/proxy.ts`, `src/lib/maintenance/`) | [features/maintenance-mode.md](docs/agents/features/maintenance-mode.md) |
| payment disputes, refund notifications, invoicing | [features/payment-disputes-refunds-invoicing.md](docs/agents/features/payment-disputes-refunds-invoicing.md) |
| event seat inventory | [features/event-seats.md](docs/agents/features/event-seats.md) |
| traditional bank transfers | [features/bank-transfers.md](docs/agents/features/bank-transfers.md) |
| PlayerStack lead forms (`src/lib/leads/`) | [features/playerstack-lead-forms.md](docs/agents/features/playerstack-lead-forms.md) |
| updater, `scripts/upgrade.sh`, upgrade APIs (`src/lib/system/`) | [updater.md](docs/agents/updater.md) |
| releases, CalVer, CI build, signing, Docker images, deploying, server instances | [release.md](docs/agents/release.md) |

### Public Product Discovery

`/sitemap.xml` is a dynamic index of `/sitemaps/<cursor>.xml` chunks (1,000 products
per keyset query). Only active, listed, currently available products are included.
English product canonicals are `/p/<slug>`, Polish canonicals `/pl/p/<slug>`.
For listed products, visitors without access see the shared `ProductPurchasePage`
at `/p/<slug>` with Product JSON-LD; existing buyers retain the content view.
Contextual purchase links continue to redirect to the non-indexed checkout.

### Runtime Configuration

**RuntimeConfig API** (`/api/runtime-config`):
- Exposes safe client-side config (Supabase URL, Stripe publishable key, etc.)
- Used by admin panel frontend
- Cached for 5 minutes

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

# Login Wall (HMAC for the content-gating handoff token — see docs/agents/features/login-wall.md)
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

Releases are manual, versioned with CalVer `YYYY.M.patch`. The full flow (creating a release, Dependabot
policy, CI pipeline, upgrade gate, release and Docker image signing, Stackpilot deploy, server instances)
is in [docs/agents/release.md](docs/agents/release.md); read it before any release or CI change.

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
