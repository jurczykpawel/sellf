<div align="center">

# Sellf

**Self-hosted platform for selling and protecting digital products**

**An alternative to** Gumroad, LemonSqueezy, Paddle. Zero platform fees.

![Version](https://img.shields.io/badge/version-2026.12.8--rc.1-blue)
![Tests](https://img.shields.io/badge/Vitest%20tests-14,000%2B-brightgreen)
![Status](https://img.shields.io/badge/Status-Production--Ready-brightgreen)
![Source Available](https://img.shields.io/badge/Source%20Available-100%25-brightgreen)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![License](https://img.shields.io/badge/License-Elastic%202.0-blue)

[🚀 Live Demo](https://demo.sellf.app) · [Documentation](https://docs.sellf.app) · [Quick-Start Guide](https://docs.sellf.app/quick-start/) · [Contributing](./CONTRIBUTING.md) · [Issues](https://github.com/jurczykpawel/sellf/issues)

</div>

<div align="center">
  <br>
  <img src="admin-panel/public/screenshots/dashboard.png" alt="Sellf Admin Dashboard" width="800">
  <p><em>Admin Dashboard: revenue analytics, sales trends, and product management</em></p>
</div>

---

## Why Sellf?

Sellf gives you **complete control** over your digital product business. No monthly fees to platforms. No revenue sharing. Your data stays on your infrastructure.

- **Stripe-powered payments** with visual setup wizard, no code required
- **One-time and recurring:** sell digital downloads, courses, memberships, SaaS subscriptions in one platform
- **Content protection** that works on any website (WordPress, Webflow, custom)
- **Sales funnels built-in:** One-Time Offers, Order Bumps, Coupons
- **Validate before you build:** waitlists for upcoming products with webhook delivery to your mailer
- **EU-compliant:** Omnibus Directive price history, GDPR consent management
- **Battle-tested:** 14,000+ Vitest unit and integration tests plus broad Playwright E2E coverage

---

## Features

<details>
<summary><strong>Payments & Checkout</strong></summary>

- Stripe Checkout Sessions with embedded Elements UI
- [Foreign sales](https://docs.sellf.app/foreign-sales/) let buyers choose a currency on eligible one-time purchases. Orders show both amounts.
- [Managed Payments](https://docs.sellf.app/payment-mode/) let Stripe sell eligible digital products through Link and issue the sales document.
- [Consent to immediate delivery](https://docs.sellf.app/custom-checkout/#consent-to-immediate-delivery) for card and bank transfer orders, with a copy emailed to the buyer
- Guest checkout with Magic Link login
- Prices in 16 currencies from the product editor (33 accepted by the API); the dashboard can convert revenue to one currency
- Pay What You Want (PWYW) pricing
- Coupons (percentage, fixed amount, per-user limits)
- [Access renewal](https://docs.sellf.app/access-renewal/): sell another period to a past buyer after access expires
- Checkout checks a payment still in progress before the buyer pays again
- Order Bumps for upselling
- Post-purchase funnel: One-Time Offers (OTO) with fallback Downsell branch and post-purchase coupons for return visits
- Per-product checkout templates (Default, Tip Jar, OTO) with custom field support per product
- Refund management with configurable periods, partial refunds, buyer refund requests with approval, and outgoing refund webhooks; a dispute suspends only the access the disputed payment gave
- Traditional bank transfers (Polish IBAN/NRB) with payment deadlines, order pages and recorded refunds: [Bank transfers](https://docs.sellf.app/bank-transfers/)
- Business checkout: one NIP / EU VAT invoice section, recipient, quantity and participant details per checkout profile: [Custom checkout](https://docs.sellf.app/custom-checkout/)
- Fakturownia invoices, issued automatically or from payment details, with retries and corrections: [Invoicing](https://docs.sellf.app/invoicing/)
- Buyer emails: the first access email is scheduled even when a guest closes the tab, with up to six retries for refused sends: [Buyer emails](https://docs.sellf.app/buyer-emails/)

</details>

<details>
<summary><strong>Subscriptions & Memberships</strong></summary>

- Recurring billing on monthly, yearly, or any Stripe interval (day/week/month/year + count)
- Optional free trials per product (set `trial_days`, card collected upfront, charge after trial)
- Anonymous checkout, no forced login at purchase. Account materializes via webhook after first payment, login (magic link) only needed to manage the subscription
- Buyer's subscription list in Sellf: cancel at period end and resume
- Cancel always at period end (customer keeps access until paid period expires)
- Refund policy honors `refund_period_days`. A full refund of a subscription payment ends the subscription at once
- After a failed renewal, access lasts `payment_grace_days` (0–90, default 14, per product)
- Outgoing webhooks for every lifecycle event (`subscription.created`, `subscription.updated`, `subscription.canceled`, `subscription.trial_ending`, `subscription.renewal_upcoming`, `invoice.paid`, `invoice.payment_failed`). Plug into n8n, Make, Listmonk, or your own mailer

</details>

<details>
<summary><strong>Waitlist & Pre-Launch Validation</strong></summary>

- Per-product `enable_waitlist` toggle. Inactive product + waitlist on = signup form. Inactive + waitlist off = 404 (so you can hide work-in-progress products without leaks)
- Email capture form with terms acceptance, Cloudflare Turnstile CAPTCHA, and disposable email blocking
- Signed-in users see their account email pre-filled with a one-click "Use a different email" override (no need to re-type for the common case, with escape hatch for shared accounts)
- Webhook delivery on `waitlist.signup` event. Plug into n8n, Make, Listmonk, or any mailer to send confirmation emails and tag subscribers per product
- Admin warnings: missing-webhook banner per product (so you don't accidentally launch a waitlist with nowhere to send signups), and "last webhook handling waitlist" warning when deleting webhooks

</details>

<details>
<summary><strong>Product Management</strong></summary>

- Product variants (Basic/Pro/Enterprise tiers)
- Sale pricing with quantity and time limits
- Timed access (30-day, lifetime, custom)
- Waitlist for upcoming products
- Categories, tags and featured products
- Product archive with retained purchase history and buyer access: [Archive](https://docs.sellf.app/api/#deleting-products-and-the-archive)
- Events: sessions with seat limits and automatic price tiers (for example 30 seats at an early price, then the regular price): [Events](https://docs.sellf.app/events/)
- Storefront templates and per-product offer pages, composed in the panel or through the API; Pro unlocks the premium templates
- Six-section product editor with starting scenarios and guided tutorials
- Buyer materials: video, downloads, external links and Markdown text: [Product materials](https://docs.sellf.app/configuration/#product-materials)
- Courses: sections and lessons built from the product materials, in Polish and English, also editable through the API and MCP: [Course content](https://docs.sellf.app/course-content/)
- Your logo and shop name in the panel and sign-in emails: [Shop name and logo](https://docs.sellf.app/configuration/#shop-name-and-logo)
- Rich descriptions with Markdown support

</details>

<details>
<summary><strong>Content Protection (Gatekeeper)</strong></summary>

- Page-level or element-level protection
- JavaScript SDK for any website
- Embeddable checkout SDK: drop a `<script>` tag on any external site (modal/inline/button variants, per-product snippet, show-price and button-label customization)
- Self-hosted Playerstack video player: protected video delivery with no third-party hosting, plus email-confirmed lead magnets from Playerstack forms: [Playerstack lead forms](https://docs.sellf.app/playerstack-leads/)
- Custom fallback content for non-buyers
- Multi-product access on single page
- License keys for sold products (Pro): signed keys mailed to the buyer, revocation list and public keys for offline checks: [License integration](https://docs.sellf.app/license-integration/)

</details>

<details>
<summary><strong>Marketing & Analytics</strong></summary>

- Google Tag Manager integration, web and Server-Side (server purchases reach GA4 with your GA4 Measurement ID): [GTM Server-Side](https://docs.sellf.app/cookie-consent/#gtm-server-side-server-container)
- Facebook Pixel with Conversions API (CAPI)
- Webhooks (HMAC-secured) for Zapier, Make, n8n: purchases, refunds, waitlists, subscriptions, invoices
- Partner commissions and co-creator shares with terms acceptance and payout eligibility: [Affiliates](https://docs.sellf.app/configuration/#affiliate-commission-worker)
- Purchase attribution: the campaign and channel of each order in payment details: [Purchase attribution](https://docs.sellf.app/purchase-attribution/)
- Ready-made [n8n workflows](./n8n/README.md) for invoices, sales reports, lead nurturing and win-back emails
- Revenue dashboard with goals, excluding known Stripe test payments by default
- Real-time sales notifications

</details>

<details>
<summary><strong>REST API v1 & Integrations</strong></summary>

- 100+ operations covering products, users, payments, refunds, coupons, webhooks, licenses, history imports, analytics, and more
- Registry-generated `/llms.txt` for agent discovery
- Fine-grained API keys with 25 permission scopes. `*` grants all scopes available when you create the key.
- Zero-downtime key rotation with configurable grace period
- Per-key rate limiting (1–1000 req/min)
- Cursor-based pagination with sorting (`sort_by`, `sort_order`), OpenAPI 3.1 spec
- Built-in MCP endpoint (`/api/mcp`, Streamable HTTP, API-key auth): tools generated from the OpenAPI description, one per allowed operation, or a compact search + call mode
- History import: bring orders, buyers and access over from a previous shop through the API or MCP, and revert a batch: [Import history](https://docs.sellf.app/import-history/)
- Bruno API collection with sample requests for products, tags, coupons, users, webhooks, API keys, analytics and system status

📖 **[Full API Documentation →](https://docs.sellf.app/api/)**

</details>

<details>
<summary><strong>Compliance & Security</strong></summary>

- EU Omnibus Directive (30-day price history)
- GDPR consent logging
- Cloudflare Turnstile CAPTCHA
- Sellf API keys stored as SHA-256 hashes, Stripe keys encrypted with AES-256-GCM when saved in the panel
- Row Level Security (RLS) policies
- Rate limiting (database, or Upstash Redis when configured)
- Audit logging
- Cookie consent: the built-in banner, or the banner from your site (Cookiebot, CookieYes, OneTrust, TrackStack; Pro): [Cookie consent](https://docs.sellf.app/cookie-consent/)
- The [standalone updater](https://docs.sellf.app/ui-upgrades/) tests startup and attempts a local database backup before migration. Check the log for backup warnings.
- Maintenance mode for updates and repairs: [Maintenance](https://docs.sellf.app/maintenance/)

</details>

For the complete feature list, see **[FEATURES.md](./FEATURES.md)**.

---

## Payment Model: Own Stripe Account

Sellf connects to **your own Stripe account**. In a regular sale, you sell directly to the buyer. With optional Managed Payments, Stripe sells through Link for an additional fee. The examples below assume regular sales.

### Cost Comparison at $10,000/month Revenue

| Platform | Fees | Monthly Cost | You Keep |
|----------|------|:------------:|:--------:|
| **Sellf + Stripe** | ~3.4% (illustrative Stripe estimate) | ~$340 | **$9,660** |
| **Paddle** | 5% + $0.50 | $600 | $9,400 |
| **LemonSqueezy** | 5% + $0.50 (base rate) | $600 | $9,400 |
| **Gumroad** | 10% + $0.50 (direct sales) | $1,100 | $8,900 |

Under these assumptions, the estimated fee difference vs Gumroad is **$760/month**, or **$9,120/year**, before hosting and tax compliance costs.

Assumptions: $50 average order, 200 transactions/month, revenue before tax. Gumroad direct sales only; Discover is excluded. Paddle and Lemon Squeezy base rates include payment processing; applicable extras, taxes and refunds are excluded. The Sellf row uses an illustrative 3.4% Stripe estimate, not a universal Stripe rate. The `/about` PLN calculator assumes 1 USD = 4 PLN and a 200 PLN average order; this is a modeling assumption, not a live exchange rate.

Official pricing checked **2026-10-15**: [Gumroad](https://gumroad.com/pricing), [Paddle](https://www.paddle.com/pricing), [Lemon Squeezy](https://www.lemonsqueezy.com/pricing).

Other competitor context, checked **2026-10-15**: [ThriveCart Standard monthly pricing](https://checkout.thrivecart.com/thrivecart-standard-monthly-plan/) is **$47/month**, billed monthly, with processing costs separate; it is not modeled in the MoR calculator above. [Gumroad supports upsells](https://gumroad.com/help/article/331-creating-upsells).

<details>
<summary><strong>What about taxes? (MoR vs Own Stripe)</strong></summary>

Platforms like Paddle, LemonSqueezy, and Gumroad act as the **Merchant of Record (MoR)**: they process payments on your behalf and handle tax compliance. Here is how that compares with a regular sale in Sellf.

| | MoR (Paddle, LS, Gumroad) | Sellf + Own Stripe |
|---|---|---|
| **Base transaction fees** | See dated pricing comparison above | **$0** platform fee |
| **Payment processing** | Included in platform fee | ~2.9% + 30¢ ([Stripe pricing](https://stripe.com/pricing)) |
| **Tax calculation** | Handled by MoR | Optional via [Stripe Tax](https://stripe.com/tax) (+0.5%) |
| **Tax filing & remittance** | Handled by MoR | Your responsibility |
| **Customer data** | Held by the MoR platform | **Fully yours** |
| **Vendor lock-in** | Customer and payment data tied to platform | **No. Self-hosted, fully portable.** |
| **Platform risk** | Account freezes, shutdowns possible | **None. You control everything.** |

**When does tax compliance become relevant?**

For EU-based sellers, the [VAT One Stop Shop (OSS)](https://vat-one-stop-shop.ec.europa.eu/) threshold is **€10,000/year** in cross-border B2C sales. Below this, you only handle VAT in your own country. Above it, you register for OSS (a single EU-wide filing) and can use [Stripe Tax](https://stripe.com/tax/pricing) to automate calculations.

**Growth path:**
1. **Starting out:** sell in your country, handle VAT normally
2. **Growing (>€10K cross-border):** enable [Stripe Tax](https://stripe.com/tax) in Sellf admin panel (+0.5% per transaction), register for EU OSS
3. **Scaling:** consider [Stripe Managed Payments](https://docs.stripe.com/payments/managed-payments) (Stripe as MoR) or a tax accountant

> **Note:** This is general information, not tax advice. Tax obligations depend on your country, business type, and revenue. Consult a qualified tax professional for your specific situation.

</details>

---

## Live Demo

Try Sellf without installing anything: **[demo.sellf.app](https://demo.sellf.app)**

- Full admin panel access, browse products, dashboard, settings
- Test checkout with Stripe test cards (`4242 4242 4242 4242`)
- Data resets every hour

<details>
<summary><strong>Screenshots</strong></summary>
<br>

| | |
|:---:|:---:|
| ![Products](admin-panel/public/screenshots/products.png) | ![Storefront](admin-panel/public/screenshots/storefront.png) |
| **Products:** manage pricing, status, and visibility | **Storefront:** your public store with free & premium products |
| ![Checkout](admin-panel/public/screenshots/checkout.png) | ![Settings](admin-panel/public/screenshots/settings.png) |
| **Checkout:** one-page purchase with upsells and tax fields | **Settings:** 5 theme presets with live preview |
| ![Dashboard Dark](admin-panel/public/screenshots/dashboard-dark.png) | ![Products Dark](admin-panel/public/screenshots/products-dark.png) |
| **Dashboard** (dark mode) | **Products** (dark mode) |

</details>

---

## Quick Start

### Prerequisites

- [Bun](https://bun.sh/) 1.3.14 (package manager and scripts; the version CI and the Docker image use. Bun 1.4 rewrites `bun.lock` on install)
- [Node.js](https://nodejs.org/) 22 (production server; the Docker image runs Node 22)
- [Docker](https://www.docker.com/) (for local Supabase)
- [Supabase CLI](https://supabase.com/docs/guides/cli) 2.109.1, the version the project is tested with (`npx supabase@2.109.1` runs it without installing)

### Run Locally

```bash
# 1. Clone
git clone https://github.com/jurczykpawel/sellf.git
cd sellf

# 2. Start database (prints the API URL and keys)
npx supabase@2.109.1 start

# 3. Install & configure
cd admin-panel
bun install
cp .env.example .env.local
# Edit .env.local: Supabase URL and keys from step 2,
# and generate the empty secrets with the commands noted in the file.
# Stripe keys can be added later in the panel's setup wizard.

# 4. Run
bun run dev
```

Open **http://localhost:3000**. Set `SELLF_ADMIN_EMAIL` to your address before the first sign-in (recommended): only that address can become the administrator. Without it, the first account with a confirmed address can become the administrator within an hour of confirming.

### Build for Production

```bash
cd admin-panel
bun run build
bun start
```

For a server, follow the [deployment guides](https://docs.sellf.app/deployment/): they run the standalone build with PM2 or Docker.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | Next.js 16 (App Router, Turbopack) |
| Language | TypeScript 6.0 |
| Database | Supabase (PostgreSQL + Auth + Realtime) |
| Styling | Tailwind CSS 4 |
| Payments | Stripe (Checkout Sessions, Elements, Webhooks) |
| Testing | Playwright E2E + Vitest unit and API tests |
| i18n | next-intl (EN, PL) |

---

## Architecture

```
sellf/
├── admin-panel/       # Next.js app (main codebase)
│   ├── src/
│   │   ├── app/       # App Router (pages, API routes)
│   │   ├── components/# React components (admin, checkout, UI)
│   │   ├── lib/       # Services, utils, Stripe, Supabase
│   │   ├── messages/  # i18n (EN, PL)
│   │   └── types/     # TypeScript definitions
│   └── tests/         # Playwright E2E + Vitest unit
├── supabase/          # Migrations, seed data, RPC functions
├── docs-site/         # docs.sellf.app (Starlight, EN + PL)
├── bruno/             # API collection (Bruno client)
├── n8n/               # Ready-made n8n workflows
├── skills/            # Agent skill for storefront templates
├── scripts/           # Utility scripts
└── docs/              # Contributor and agent guides
```

---

## Configuration

All integrations can be configured via the admin panel (encrypted storage) or environment variables.

| Integration | Admin Panel | Env Variables | Notes |
|-------------|:-----------:|:-------------:|-------|
| Stripe | ✓ | ✓ | Visual wizard available |
| GUS REGON (PL) | ✓ | ✓ | Polish company auto-fill |
| Currency Rates | ✓ | ✓ | ECB free, or paid providers |
| Google Tag Manager | ✓ | - | Container ID; Server-Side: container URL + GA4 Measurement ID |
| Facebook Pixel | ✓ | - | Pixel ID + CAPI token |
| Fakturownia | ✓ | - | Invoices ([Invoicing](https://docs.sellf.app/invoicing/)) |

See **[FEATURES.md](./FEATURES.md)** for details on all integrations.

---

## Deployment

### One-Click Deploy

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fjurczykpawel%2Fsellf&root-directory=admin-panel&env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY,STRIPE_SECRET_KEY,STRIPE_PUBLISHABLE_KEY,SITE_URL,CHECKOUT_BINDING_SECRET,TRUSTED_PROXY,APP_ENCRYPTION_KEY,LOGINWALL_SECRET&envDescription=All%20variables%20required%20for%20a%20production%20deploy.%20The%20%2Asecret%2A%2Fkey%20fields%20need%20to%20be%20generated%20locally%20—%20see%20guide%20for%20one-liner%20commands.%20Set%20TRUSTED_PROXY%3Dtrue%20literally.&envLink=https%3A%2F%2Fdocs.sellf.app%2Fquick-start%2F&project-name=sellf&repository-name=sellf)
[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/jurczykpawel/sellf&base=admin-panel)

> **👋 First time setting up an online store?** Read the **[QUICK-START guide](https://docs.sellf.app/quick-start/)** — it's a click-by-click walkthrough that gets you online in ~20 minutes, mostly in your web browser. One step pastes ready commands into a terminal; no programming.

> **Already done this before?** The Vercel/Netlify buttons above lead to the deploy form. See the [detailed deploy guide](https://docs.sellf.app/deployment-vercel-netlify/) for what to paste into each field. For just the Supabase database part, see [Supabase setup](https://docs.sellf.app/supabase-setup/).

> **Self-hosting on your own server:** see [Coolify](https://docs.sellf.app/deployment-coolify/) (easiest self-hosted), [Mikrus / VPS](https://docs.sellf.app/deployment-mikrus/) (cheap VPS via PM2), or [Full-Stack](https://docs.sellf.app/full-stack/) (full Docker Compose with self-hosted Supabase).

### Manual Deploy

| Guide | Best For |
|-------|----------|
| **[Quick-Start](https://docs.sellf.app/quick-start/)** | First-time deploy via the Vercel button (recommended for non-technical users, $0 while you test) |
| **[VPS / mikr.us](https://docs.sellf.app/deployment-mikrus/)** | Cheapest path — your own Linux VPS (~$1-5/month, requires terminal) |
| **[Coolify](https://docs.sellf.app/deployment-coolify/)** | Self-hosted with a nice dashboard, ~$9/month on Hetzner |
| **[All deployment options](https://docs.sellf.app/deployment/)** | Docker, Full-Stack, PM2 Cluster, and other advanced setups |

> **Server requirements:** Sellf alone runs on 384 MB RAM. Benchmarked at **0 errors under 30 concurrent users** on a [$9/year VPS](https://mikr.us/?r=pavvel). No Docker needed — plain Node.js + PM2.

---

## Documentation

| File | Description |
|------|-------------|
| [📖 docs.sellf.app](https://docs.sellf.app) | Full searchable documentation (Quick Start, Deployment, API, Configuration) |
| [FEATURES.md](./FEATURES.md) | Complete feature list with roadmap |
| [Quick Start](https://docs.sellf.app/quick-start/) | Beginner-friendly deploy guide (mostly in the browser, ~20 min) |
| [Deployment](https://docs.sellf.app/deployment/) | All deployment paths with decision tree |
| [Stripe Testing Guide](https://docs.sellf.app/stripe-testing-guide/) | Testing payments locally |
| [BACKLOG.md](./BACKLOG.md) | Development roadmap |
| [Connect your AI agent](https://docs.sellf.app/connect-ai-agent/) | MCP setup (Claude Code, Claude Desktop, Codex, Cursor) |
| [Webhooks](https://docs.sellf.app/webhooks/) | Signed business events and their payloads |
| [Import history](https://docs.sellf.app/import-history/) | Moving orders, buyers and access from a previous shop |

---

## Roadmap

- [x] Dark/Light theme with admin control
- [x] Theme System (presets, editor, import/export)
- [x] REST API v1 with OpenAPI 3.1
- [x] Built-in MCP endpoint generated from the OpenAPI description
- [ ] MCP sign-in with OAuth (Claude.ai / ChatGPT connectors)
- [x] Simple Funnel System (OTO chaining)
- [x] Stripe Subscriptions (recurring billing, trials, cancel and resume)
- [ ] Zero-Config Setup Wizard (no .env needed)
- [x] Signed buyer-notification webhooks and optional Supabase email retries
- [ ] Native email-provider integrations and delivery analytics
- [x] Fakturownia invoicing with retries and correction tracking
- [x] History import from a previous shop (API and MCP)
- [ ] Additional invoice providers and direct KSeF integration
- [ ] Subscription upgrades/downgrades and MRR/churn dashboard

Full roadmap: [BACKLOG.md](./BACKLOG.md)

---

## Project Stats

```
├── Vitest unit/integration tests and Playwright E2E coverage
├── 150+ API routes (v1 REST API + admin + public)
├── 102 database tables, all with Row Level Security
├── 320+ RPC functions
├── 183 RLS policies
├── MCP endpoint generated from the OpenAPI description
└── 2 languages (EN, PL)
```

---

## Support This Project

Sellf is free and source-available. If it saves you money on platform fees, consider supporting development by buying Sellf Pro — it removes the "Powered by Sellf" watermark and unlocks the Theme Editor.

| Tier | Price | What it unlocks |
|------|-------|-----------------|
| **Free** | $0 | Everything core — unlimited products, sales, buyers (Elastic License 2.0) |
| **Registered** | $0 | + payment CSV export, new API keys and webhook endpoints (free key from sellf.app) |
| **Pro** | $59 one-time | + remove "Powered by Sellf" branding, Theme Editor, premium storefront templates, granular API-key scopes, license keys for sold products, webhook product filters and custom payloads, cookie banner from your site |
| **Business** | Talk to us | Custom / enterprise — [hello@sellf.app](mailto:hello@sellf.app) |

**[Get Sellf Pro →](https://sellf.techskills.academy/checkout/sellf-pro)**

---

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup and guidelines. Dependency PRs are reviewed before merging: libraries and Docker updates are grouped monthly, GitHub Actions quarterly, with no automatic merge. See the [maintenance policy](https://docs.sellf.app/ui-upgrades/#for-contributors).

Ways to contribute:
- Report bugs via [Issues](https://github.com/jurczykpawel/sellf/issues)
- Submit feature requests
- Open Pull Requests
- Improve documentation or translations

---

## Security

Sellf handles sensitive data (Stripe API keys, payment transactions, user accounts), so security is treated as a first-class requirement, not an afterthought.

**What we do:**

- **Regular penetration testing** — automated and manual security audits covering OWASP Top 10, with 280+ test cases across authentication, authorization, input validation, CORS, CSRF, injection vectors, business logic, and infrastructure
- **Row Level Security (RLS)** on every database table — enforced at the PostgreSQL level, not just the application layer
- **Zero platform access to your keys** — Stripe credentials stay on your server: in `.env.local`, or encrypted (AES-256-GCM) in your own database when you use the setup wizard. Sellf calls Supabase, Stripe, the integrations you turn on (for example GUS, exchange rates, Fakturownia, Facebook CAPI and your webhooks), GitHub (update check), the legal document generator when you use it, and an anonymous, opt-out [telemetry](#telemetry) ping (no PII, no revenue, no domain) you can switch off with one env var
- **Built-in Security Audit panel** — Settings > System runs 20 automated checks against your Supabase and app configuration, with actionable fix instructions for each issue found
- **Secure defaults** — CORS locked to your domain only, `HttpOnly` + `Secure` cookies, Content-Type validation, rate limiting on all public endpoints, webhook signature verification

**Your Stripe keys stay on your server.** Sellf is fully self-hosted — there is no SaaS component, no cloud dependency, and no way for anyone (including us) to access your credentials.

See [SECURITY.md](./SECURITY.md) for reporting vulnerabilities.

---

## Telemetry

Sellf sends **anonymous, opt-out usage telemetry** about once a day so we can see which features get used and on what runtimes — the same model as n8n's diagnostics. It runs only in production on a public host (never on localhost or private/dev hosts) and prints a one-line notice on boot.

**What we collect:** software and runtime versions, coarse host buckets (CPU/RAM band, OS, arch), feature flags (which integrations are enabled), and coarse **capped** counts of products, users, and transactions — plus a random per-instance id and your license tier.

**What we never collect:** no emails or customer rows, no revenue or amounts, no raw domain, no license key, no IP address — **no PII of any kind**. The wire payload is validated before every send: the top level and the identity block are strict (no extra or PII fields can ride there), while the deployment and metrics sections are curated coarse maps — deployment is a fixed set of coarsened keys plus a curated flags object, and metrics holds numeric counts only, so no string can sneak in. Reports are retained for **120 days**, then deleted.

Because the data is anonymous and contains no personal data, **no DPA is required** for Sellf telemetry.

**Opting out (env-only — there is no in-app toggle):** set either of these in `.env.local` and restart:

```env
SELLF_TELEMETRY_DISABLED=true
# or
SELLF_TELEMETRY_ENABLED=false
```

You can also point telemetry at your own receiver with `TELEMETRY_URL=https://your-receiver/v1/ingest` (must be https). Full details: **[Telemetry & Privacy](https://docs.sellf.app/telemetry/)**.

---

## Acknowledgments

Built with [Next.js](https://nextjs.org/), [Supabase](https://supabase.com/), [Stripe](https://stripe.com/), [Tailwind CSS](https://tailwindcss.com/), [Playwright](https://playwright.dev/), [Vitest](https://vitest.dev/), and [next-intl](https://next-intl.dev/).

---

## Support

Sellf takes 0% commission, so there's no platform fee funding development. If it's
making you money, you can pour me a glass:

[![🍷 Pour me a glass](https://img.shields.io/badge/🍷_Pour_me_a_glass-FFDD00)](https://sellf.techskills.academy/checkout/tip-sellf?utm_source=github&utm_medium=readme&utm_campaign=tip-jar)

## License

Elastic License 2.0 (source-available, not OSI open source). See [LICENSE](./LICENSE) for details.

---

<div align="center">

**[Website](https://sellf.app)** · **[Documentation](https://docs.sellf.app)** · **[Report Bug](https://github.com/jurczykpawel/sellf/issues)**

</div>

![](https://stats.techskills.academy/pixels/github?url=/readme/sellf)
