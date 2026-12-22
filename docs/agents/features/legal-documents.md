# Generated legal documents (Terms of Service, Privacy Policy)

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
