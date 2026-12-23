# Consent providers ("Banner from your site")

`integrations_config.consent_provider` = `sellf` (built-in banner) or `external` (the seller's consent system, Pro). Seller docs: `docs-site/.../cookie-consent.md` (+ `pl/`). Code: `admin-panel/src/lib/consent/`.

| Part | File |
|---|---|
| stored settings, Zod schema (`external_consent`: adapter, snippet, trackstack, mapping, origins) | `external/settings.ts`, `external/adapter-ids.ts` |
| TrackStack site config check (mirror of `zt()`/`Pt()` in the vendor `visitor-prefs.js`, contract test) | `external/trackstack-config.ts` |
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
- The embed loader (`/embed/v1/checkout.js`) has the consent mode written into it, so it is cached for 5 minutes only (`max-age=300, stale-while-revalidate=60`). No `s-maxage`: it would turn `stale-while-revalidate` off on the CDN.
- Whatever records consent waits for the system (`settleExternalConsent`, 3 s from adapter start): events (`trackEvent`), the entry visit and orders (`readBrowserAttribution`). Pass the tracking config where it can run before TrackingProvider's effect.
- A readable consent cookie beats the browser's declaration, and the declaration counts only in external mode (`resolveRequestConsent`): the Sellf banner always leaves its cookie.
- Page addresses leave through `trackedUrl()` (`lib/tracking/tracked-url.ts`): Umami, CAPI proxy, `dispatchTrackingEvent`. No tool loads where `isUntrackedPath()` is true (panel, `/order/`).
- CSP sources come from `cspOrigin()` (`external/settings.ts`); saving refuses an address it rejects, a stored one is left out of the header.
- `tracking_logs` keeps 90 days (`purge_tracking_logs`, daily cron); refused requests add no row.
- On the native checkout, Pay reads the current decision again. `CustomPaymentForm` sends `settleConsentLevel()` for external banners and `update-payment-metadata` resolves the cookie first. A missing Sellf cookie means `none`. The external-page embed reads the decision when it creates the Stripe session, before Stripe renders its own Pay button.
- Pasted HTML is stored as a script list only; `src` is https, attributes are allow-listed, `nonce` comes from the request.
- Banner code and its CSP origins exist only on shop and purchase pages: one allow-list, `isConsentBannerPath()` in `external/page.ts`, serves `<head>` (layout) and CSP (`proxy.ts`). Admin panel, sign-in, buyer account and auth callbacks get nothing; a new public page must be added there on purpose.
- Payment pages (`isPaymentPath`: checkout, payment status, `/payment/success|error`) are never reloaded on withdrawal.
- Sellf has no default sGTM origin. The TrackStack block always carries `sgtmOrigins` (the seller's list or `[]`), because the vendor file defaults a missing key to TSA's own server. `umami.websiteId` needs `umami.src` for the same reason.
- `<html data-sellf-consent>` = the decision Sellf acted on (`unknown`, `none`, `analytics`, `marketing`, `all`); E2E waits for it instead of sleeping.
- Detection of the consent system stops after 10 s (stays `unknown`).
- Saves go through `saveIntegrationsConfig` → RPC `update_integrations_config` (row + `audit_log`, secrets redacted). Pro is asked only when a save touches the external settings; a running mode needs no license; back to `sellf` is always allowed (the panel does not resend `external_consent` then).
- The live-check frame carries `data-consent-check` (Sellf loads no GTM or Pixel) and opens `/<locale>/privacy?consent-check=1`: the proxy turns the parameter into `x-sellf-consent-check` on banner paths, and the TrackStack block then has no tools, `gtmId` or Umami, so TrackStack loads nothing either. `frame-src` includes `'self'` for it.
- Extra CSP sources are bare https origins; `origins` + TrackStack `sgtmOrigins` + `umami.src` ≤ 10.
- Saving checks the TrackStack block with TrackStack's rules and `cookie.domain` against the shop host (`prepareExternalConsent`, panel: `settingsFromDraft`). Listed inline code must not contain `</script` (any case).
- Messages with `<script>` need ICU quoting (`'<script>'`), or next-intl reads a rich-text tag.

## Tests

`tests/unit/consent/`, `tests/unit/attribution/browser-external-entry.test.ts`, `tests/consent-external.spec.ts` (stand-ins in `tests/fixtures/fake-cmp/`, foreign origin), `tests/consent-panel.spec.ts` (its no-Pro case needs a server without `E2E_MODE`, see the file header), `tests/api/integrations-consent.test.ts`, `supabase/tests/integrations-config.sql`.

## Not covered

`integrations_config` keeps `UPDATE` for `authenticated` admins (RLS policy "Admins manage config"): the currency and GUS actions still write it with the user's client. A direct PostgREST write can therefore skip the Pro gate and `audit_log`; render re-validates the settings, so it grants nothing new. Planned for 2026.12.5 (`priv/BACKLOG-FUNKCJI.md`).
