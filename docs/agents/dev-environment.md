# Development environment

Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged.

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
- **Server modules in specs:** `playwright.config.ts` loads specs with `tests/tsconfig.playwright.json`, which maps `server-only` to the stub Vitest uses. Without it one spec importing such a module stops the collection of every test (`Total: 0 tests`). Check with `bunx playwright test --list`.
- **Currency conversion (`currency-conversion.spec.ts`, `currency-config.spec.ts`):** the E2E dev server never calls the real frankfurter.dev host. `playwright.config.ts` starts a tiny local fixed-rate server (`scripts/fx-rate-stub-server.mjs`) as an extra `webServer` entry and points the dev server's `ECBProvider` at it via `CURRENCY_ECB_BASE_URL` (see `.env.example`). This keeps the suite deterministic and independent of network/third-party uptime. The override is a test-only seam — `assertCurrencyProviderBaseUrl` (`src/lib/security/startup-assertions.ts`) refuses to boot in production if `CURRENCY_ECB_BASE_URL` is set to anything other than the real host.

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

# AES-256-GCM key encrypting every DB-stored secret (Stripe DB-mode key and its
# Stripe webhook signing secret, outbound webhook signing secrets, license-issuer
# keys). Production startup refuses to boot without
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

## Important Notes

- **Local-First Development**: All work is currently focused on local development and testing.
- **Strict Deployment**: No remote deployments (e.g., to "mikrus") are allowed without explicit user instruction after local verification.
- **Production vs Local**: Configuration generation behaves differently (minification, obfuscation).
- **First Run**: a shop without an admin gives the role at sign-in: to `SELLF_ADMIN_EMAIL`, or without it to the first confirmed account. The seeded `demo@sellf.app` is already admin.
- **Guest Purchases**: Purchases made before registration are claimed after e-mail confirmation.
- **Rate Limits**: Aggressive rate limiting on public functions; adjust if needed for testing.
- **Caching**: 5-minute TTL on access checks; clear cache when testing access changes.
- **Locales**: Only English (en) and Polish (pl) are configured.
