# Architecture reference

Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged.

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
  - `GET/POST /api/v1/products` and `GET/PATCH/DELETE /api/v1/products/:id` accept `categories: string[]` and `tags: string[]` (UUID arrays, max 50; PATCH uses replace semantics; unknown category/tag ids → 400 with `details.categories`/`details.tags` before any write (`assertProductTermsExist`); a database failure writing the links still surfaces as `_warnings` with HTTP 207)
  - `GET/POST /api/v1/tags` and `GET/PATCH/DELETE /api/v1/tags/:id` — full CRUD for tag dictionary; slug regex `^[a-zA-Z0-9_-]+$`

**2. Database (PostgreSQL + Supabase)**
- Core tables: `products`, `user_product_access`, `payment_transactions`, `guest_purchases`, `rate_limits`, `audit_log`
- All tables have RLS policies
- Database functions for access control: `check_user_product_access()`, `batch_check_user_product_access()`, `grant_free_product_access()`
- Triggers: `handle_new_user_registration()` (profile, claim guest purchases; the admin role: `claim_first_admin()` after a sign-in)
- Scheduled jobs: Rate limit cleanup (hourly via pg_cron)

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
