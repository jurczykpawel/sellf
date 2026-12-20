# Consent providers ("Banner from your site")

`integrations_config.consent_provider` = `sellf` (built-in banner) or `external` (the seller's consent system, Pro). Seller docs: `docs-site/.../cookie-consent.md` (+ `pl/`). Code: `admin-panel/src/lib/consent/`.

| Part | File |
|---|---|
| stored settings, Zod schema (`external_consent`: adapter, snippet, trackstack, mapping, origins) | `external/settings.ts`, `external/adapter-ids.ts` |
| pasted code parser ⇄ formatter, error codes | `external/snippet.ts` |
| browser adapters and one reading per page | `external/index.ts`, `external/adapters/` |
| head scripts and CSP sources | `external/page.ts`, `components/consent/ConsentHeadScripts.tsx`, `proxy.ts` |
| GTM / Pixel after consent, withdrawal | `external/runtime.ts`, `components/TrackingProvider.tsx` |
| consent read by the server | `server.ts`, `external/server-cookies.ts` |
| panel: draft, live check, UI | `external/panel.ts`, `external/live-check.ts`, `components/integrations/ConsentModeSettings.tsx` |
| embed bundle | `external/embed-entry.ts` → `public/embed/v1/consent-adapters.js` (`bun run consent:bundle`, checked by PR CI) |

## Invariants

- No decision = no consent. `unknown` never loads a tag and is stored as `none`; a later decision still applies.
- One adapter per page; results are never mixed.
- Whatever records consent waits for the system (`settleExternalConsent`, 3 s from adapter start): events (`trackEvent`), the entry visit and orders (`readBrowserAttribution`). Pass the tracking config where it can run before TrackingProvider's effect.
- A readable consent cookie beats the browser's declaration.
- Pasted HTML is stored as a script list only; `src` is https, attributes are allow-listed, `nonce` comes from the request.
- Banner code never renders under `/dashboard`; payment pages are never reloaded on withdrawal.
- Saves go through `saveIntegrationsConfig` → RPC `update_integrations_config` (row + `audit_log`, secrets redacted). Pro is asked only when a save touches the external settings; a running mode needs no license; back to `sellf` is always allowed (the panel does not resend `external_consent` then).
- The live-check frame carries `data-consent-check`: Sellf loads no GTM or Pixel in it. `frame-src` includes `'self'` for it.
- Extra CSP sources are bare https origins (`origins`, max 10).
- Messages with `<script>` need ICU quoting (`'<script>'`), or next-intl reads a rich-text tag.

## Tests

`tests/unit/consent/`, `tests/unit/attribution/browser-external-entry.test.ts`, `tests/consent-external.spec.ts` (stand-ins in `tests/fixtures/fake-cmp/`, foreign origin), `tests/consent-panel.spec.ts` (its no-Pro case needs a server without `E2E_MODE`, see the file header), `tests/api/integrations-consent.test.ts`, `supabase/tests/integrations-config.sql`.

## Not covered

TrackStack configuration is checked only for being a JSON object (no `validateConfig`, no check that `cookie.domain` covers the shop); the panel's live check is the way to see a wrong one.
