# Login Wall (content gating snippet)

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
use Element gating's `POST /api/loginwall/verify` (documented in [element-gating.md](element-gating.md) — or
`SellfGate.verify()` from a page that already has the gate snippet), which
re-reads live access on the Sellf server for every call. Do not reach for the
whole-page Login Wall when that's the requirement.

**Limits of `/api/loginwall/verify`:** the token signature is checked before the limit. A valid token of a
signed-in user: 120 a minute per user (a seller's server is one address for all its buyers). Everything
else: 120 a minute per network in its own bucket (`loginwall_verify_invalid`). Server examples (gate snippet
window) answer 503 to a 429, never 403.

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
   the seller page's initial render. A visitor who signs in with the button of an email link gets
   here through a page that refreshes to this route, not a redirect from the form's `POST`: CSP
   `form-action 'self'` would block the 307 to the seller's domain.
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
