# Magic link authentication and buyer emails

Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged.

### Magic Link Authentication (data flow)

1. Browser calls `sendMagicLinkRequest()` → `POST /api/auth/magic-link` with the captcha token. Browsers never call Supabase's OTP endpoint directly.
2. The route calls `requestMagicLink()` (`src/lib/auth/magic-link/request.ts`), which checks an IP-scoped rate limit, verifies the captcha via `verifyCaptchaToken()` (ALTCHA payloads are single-use — see below), validates the email, and builds the redirect URL.
3. `requestMagicLink()` calls `sendTrustedMagicLink()` (same module), which enforces a per-email rate limit and then calls `deliverMagicLink()` (`src/lib/auth/magic-link/deliver.ts`) — the only place in the codebase that calls `auth.signInWithOtp`, using the service-role client. Supabase Auth skips its own captcha check for service-role callers, so every caller of `deliverMagicLink()` must go through captcha verification (`requestMagicLink`) or an already-proven trust signal such as a completed Stripe payment (`sendTrustedMagicLink` called directly).
4. Server-side callers that already trust their own gate (`/api/embed/free-access` uses `requestMagicLink()` since it is still a public, unauthenticated form; the post-checkout `payment-status` page uses `sendTrustedMagicLink()` directly, since access there is already proven by a verified Stripe session) never call `deliverMagicLink()` themselves — an ESLint rule restricts that import to `request.ts`.
5. The email link carries `token_hash` (custom templates), not `{{ .ConfirmationURL }}` — it works from any device without a PKCE cookie. Locally captured by Mailpit; in production sent by the configured SMTP.
6. User clicks the link → `/auth/callback` calls `verifyOtp({ token_hash, type })` → session stored in cookies.
7. Email and OAuth returns share `getLoginReturnPath()`: localized affiliate application and product-access destinations retain their complete query. Other arrivals use the callback's role-based default (admins → `/dashboard`, everyone else → `/my-products`); plain login links omit `redirect_to`. Public return parameters use `resolveSafeRedirectPath()` and navigation uses its resolved path.

Supabase Auth's own captcha setting (`security_captcha_enabled` in the dashboard, or `GOTRUE_SECURITY_CAPTCHA_*` if self-hosting GoTrue) is independent of the above — it only affects direct calls to `/auth/v1`, which this app no longer makes from the browser. Keep it enabled where available as defense in depth; verify with `scripts/verify-auth-captcha.sh`.

A solved ALTCHA payload is consumed exactly once: `verifyCaptchaToken()` records it in `public.captcha_nonces` (keyed by a hash of the payload's signature) and rejects a second use, so the payload can't be replayed for the rest of its validity window.

### Magic-Link Delivery Gate

`signInWithOtp` may only be called from `src/lib/auth/magic-link/deliver.ts` (`deliverMagicLink()`) — every other call site is a lint error (`eslint.config.mjs`, `no-restricted-syntax`). `deliverMagicLink()` itself may only be imported from `src/lib/auth/magic-link/request.ts` and its retry worker `retry.ts` (`no-restricted-imports`) — every server call site goes through `requestMagicLink()` (captcha + IP/email rate limits) or `sendTrustedMagicLink()` (per-email rate limit only, for callers that already proved trust another way, e.g. a verified Stripe payment). Browsers request a magic link via `sendMagicLinkRequest()` → `POST /api/auth/magic-link` → `requestMagicLink()`. See "Magic Link Authentication" above.

**Purchase mail retry:** the post-payment login link (`post_checkout`) and the free-license key mail pass `retry` to `sendTrustedMagicLink()`. When the auth mailer refuses (Supabase 429 `over_email_send_rate_limit`, cooldown, transient failure, or our per-email cap) the mail is parked in `auth_mail_retries` (service role only, one row per email + redirect) and `runAuthMailRetries()` delivers it with backoff (5/15/30/60/120 min, 6 attempts) from the in-process worker (production, every minute) or `/api/cron?job=auth-mail-retry`; account mail data (license key) is cleared after each attempt. The API answers `{ ok:false, code, queued:true }` and the payment page tells the buyer the link will arrive automatically. Interactive flows (login, free signup) are not parked. Migration `20261110235907_release_2026_11_0_attribution_mail_analytics.sql`.

### Buyer email channel

`shop_config.supabase_buyer_emails` is false on new shops, true for existing installations on upgrade. Settings → Shop exposes the validated admin-only toggle. `deliverMagicLink` strips transactional context when off and skips notification-only messages; authentication and guest access links remain. Retry workers apply the current policy. `order.participants_needed` carries the personal link for each reminder stage, `license.issued` adds `licenseKey` at signed delivery time, and `purchase.completed` includes entitled event details under `buyerMail`. See docs-site buyer-emails pages for Mailstack setup.

E2E: the setting is one row shared by every Playwright worker. Specs never save/restore it themselves; they take the cross-worker lease in `tests/helpers/buyer-email-setting-playwright.ts` (`useSupabaseBuyerEmails()` = needs it on, `holdBuyerEmailSettingExclusively()` = flips it). The first holder saves the value, the last restores it.
