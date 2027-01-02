# AGENTS.md — Sellf AI Coding Agent Guide

This file provides comprehensive guidance for AI coding agents (Claude Code, Gemini, etc.) working with the Sellf repository.

Terminy domenowe → [docs/domain-glossary.md](docs/domain-glossary.md); używaj ich w kodzie, UI i rozmowie; nowy termin dopisz tam.

## Project Overview

Sellf is a self-hostable monetization platform built on Next.js, Supabase, and Stripe. It consists of three main components:

1. **Admin Panel** (`admin-panel/`): Next.js 16 dashboard for product/user management and checkout
2. **Database Layer** (`supabase/`): PostgreSQL with Row Level Security (RLS)
3. **Marketing Landing** (`landing/`): independent static Astro site for `sellf.app`, Polish at `/` and English at `/en/`; no database or application runtime. Build from `landing/` with `bun run build`, verify with `bun run typecheck`, `bun run lint`, and `bun run test`. `bun run preview` serves the artifact locally on port 4404 with the Pages headers adapted to local HTTP. Analytics is disabled unless explicitly configured at build time.

Sellers ship a small loader snippet (`/embed/v1/checkout.js`) on their own pages to render the Stripe Embedded Checkout for a Sellf product.

**Technical Stack:**
- **Framework:** Next.js 16 (App Router, Turbopack), React 19
- **Database:** Supabase (PostgreSQL + RLS)
- **Payment:** Stripe SDK v23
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
bun run ttt            # Full integration and E2E pipeline
bun run tttt           # Reset local Supabase database, then run the same pipeline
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

### Run the full integration and E2E pipeline after a database reset (from admin-panel/)

`bun run ttt` runs API integration tests, the PlayerStack lead contract, sharded Chromium E2E tests,
rate-limiting tests, production runtime URL checks and section fixtures.
`bun run tttt` resets the local Supabase database before running the same pipeline.

## Core rules (short form; full text in the linked files)

- **Security first.** Every table has RLS, explicit policies and least-privilege grants; SECURITY DEFINER
  functions use `SET search_path = ''`; admin checks `(select public.is_admin())`; service-role checks
  `(select auth.role())`; verify admin (`requireAdminApi()`) before `createAdminClient()`; validate input
  with Zod on client and server; public endpoints are rate limited; `fetch()` to user URLs uses
  `redirect: 'error'`; env vars throw when missing. Full rules #1–#13, rate-limiting layers, checklist:
  [docs/agents/security-rules.md](docs/agents/security-rules.md).
- **Magic links** go only through `requestMagicLink()` / `sendTrustedMagicLink()`; `signInWithOtp` lives only in
  `deliver.ts` (ESLint enforces it): [features/magic-link-and-buyer-emails.md](docs/agents/features/magic-link-and-buyer-emails.md).
- **Audit log:** a database change writes its `audit_log` entry in the same transaction (RPC); an effect
  outside the database records a `*_requested` intent first. **Integrations:** no new direct integrations,
  only signed webhooks for every business event. Both in full: [code-conventions.md](docs/agents/code-conventions.md),
  [features/outbound-webhooks.md](docs/agents/features/outbound-webhooks.md).
- **No workarounds**, TDD (RED → GREEN → REFACTOR), `bun run lint` / `typecheck` / `build` / `test:unit`
  before finishing; `git diff` before commit; read `vault/brands/_shared/reference/coding-standards.md`
  before coding. Imports, naming, server actions, error handling, file management:
  [docs/agents/code-conventions.md](docs/agents/code-conventions.md).
- **Scope and changes:** confirm before going beyond the request; never revert changes unless asked;
  local-first work, test fixtures and created files are permanent (Core Mandates in code-conventions.md).

## Database migrations (short form)

New migration: `npx supabase migration new <name>`, append it to `supabase/migration-order.txt`, refresh
`supabase/schema.snapshot.sql` (`bun run schema:snapshot`) in the same commit, regenerate types
(`npx supabase gen types typescript --local > admin-panel/src/types/database.ts`). Before a release the cycle's
migrations are consolidated (snapshot must not change, `schema:check`); released migrations are never edited;
shared TEST/demo environments are never migrated by hand; upgrades apply all pending SQL in one transaction.
Full release migration policy (points 1–10), checklist, SQL via `docker exec`:
[docs/agents/migrations.md](docs/agents/migrations.md).

## Documentation release gate (short form)

Every non-merge `feat`/`fix`/`perf` (or breaking) commit needs an entry keyed by its full SHA in
[docs/release-docs.json](docs/release-docs.json), added in a follow-up `docs:` commit, listing EN pages of
`docs-site/src/content/docs/` whose `pl/` version also exists (never list `pl/` paths) (or `["none — specific reason"]` for a technical fix). Never relabel a
behaviour change to dodge it. `release:bump` refuses missing entries. Full rules and the pre-tag review:
[docs/agents/release.md](docs/agents/release.md) → "Documentation release gate".

## Key Implementation Details

Feature reference lives in `docs/agents/` so this file stays under the Claude Code context limit.
**Before you change a feature below, read its file first**: each holds the invariants, data flow and
tests for that area, and code review checks changes against it. When behaviour changes, update that
file in the same commit.

| Touching… | Read first |
|---|---|
| architecture, routes, data model, file layout, sitemap, runtime config | [architecture.md](docs/agents/architecture.md) |
| security rules (RLS, grants, SECURITY DEFINER, rate limiting, service role, SSRF) | [security-rules.md](docs/agents/security-rules.md) |
| code style, imports, naming, server actions, workflow (TDD, verification), docs files | [code-conventions.md](docs/agents/code-conventions.md) |
| migrations, migration order, schema snapshot, types, SQL on the local DB | [migrations.md](docs/agents/migrations.md) |
| env vars, troubleshooting, Supabase CLI version, Playwright helpers | [dev-environment.md](docs/agents/dev-environment.md) |
| magic link login, purchase mail retry, buyer email channel (`src/lib/auth/magic-link/`) | [features/magic-link-and-buyer-emails.md](docs/agents/features/magic-link-and-buyer-emails.md) |
| deleting / archiving / restoring products | [features/product-archive.md](docs/agents/features/product-archive.md) |
| storefront templates, snapshots, `src/lib/storefront-templates/` | [features/storefront-templates.md](docs/agents/features/storefront-templates.md) |
| API v1 operations, OpenAPI spec, MCP endpoint (`src/lib/api/openapi/`, `src/lib/mcp/`) | [features/api-v1-registry-and-mcp.md](docs/agents/features/api-v1-registry-and-mcp.md) |
| order placement, checkout profiles, guest→registered user, participants added after payment, purchase flow, cart changes (W219), set-price coupons, free checkout field context | [features/order-placement-and-checkout.md](docs/agents/features/order-placement-and-checkout.md) |
| first admin assignment, deleting a user | [features/users.md](docs/agents/features/users.md) |
| outbound webhook delivery | [features/outbound-webhooks.md](docs/agents/features/outbound-webhooks.md) |
| consent mode, "Banner from your site", consent adapters (`src/lib/consent/`) | [features/consent-providers.md](docs/agents/features/consent-providers.md) |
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
| history import (`src/lib/imports/`, `/api/v1/imports`, imported orders in the panel) | [features/import-history.md](docs/agents/features/import-history.md) |
| PlayerStack lead forms (`src/lib/leads/`) | [features/playerstack-lead-forms.md](docs/agents/features/playerstack-lead-forms.md) |
| updater, `scripts/upgrade.sh`, upgrade APIs (`src/lib/system/`) | [updater.md](docs/agents/updater.md) |
| releases, documentation release gate, CalVer, CI build, signing, Docker images, deploying, server instances | [release.md](docs/agents/release.md) |

## CI/CD & Release Flow

Releases are manual, versioned with CalVer `YYYY.M.patch`. The full flow (creating a release, Dependabot
policy, CI pipeline, upgrade gate, release and Docker image signing, Stackpilot deploy, server instances)
is in [docs/agents/release.md](docs/agents/release.md); read it before any release or CI change.

## Deployment Policy

**CRITICAL**: Deployment to the remote server (e.g., "mikrus") is **RESTRICTED**.
- All development and testing must be performed **LOCALLY**.
- No automatic deployments or manual deployments to remote servers should be initiated by the AI.
- Only the **USER** decides when the application is ready for deployment after verifying all features locally.

