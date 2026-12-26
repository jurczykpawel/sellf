# Element gating (per-element content + features)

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

**The token belongs to one page.** The gate signs the origin of `redirect` as `aud`. `/api/loginwall/verify`
compares it with the `Origin` header when the browser sends one, and with the optional body field `origin` that a
seller's server may send (the address of the page that shows the gate); any mismatch answers `access: false`.
A server that sends no `origin` is checked as before. Tokens without `aud` (issued before 2026.12.6) stay valid
until their 30 minutes end.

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
  // origin: the address of your page that shows the gate
  body: JSON.stringify({ product: "slug", origin: "https://your-site.example" }),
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
