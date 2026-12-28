# License Tier Registry

A small set of admin-panel features are gated by a license tier (`free`, `registered`, `pro`, `business`). The registry lives in `admin-panel/src/lib/license/features.ts` and the resolver in `admin-panel/src/lib/license/resolve.ts`. Currently gated:

- `csv-export` — payment CSV export (`registered+`)
- `api-keys` — creating an API key, `POST /api/v1/api-keys` (`registered+`; existing keys keep working)
- `webhooks` — creating a webhook endpoint, `POST /api/v1/webhooks` (`registered+`; existing endpoints keep firing)
- `watermark-removal` — hides the "Powered by Sellf" badge on checkout / product pages (`pro+`)
- `theme-customization` — saving custom themes (`pro+`)
- `api-key-scopes` — broader API key scopes (`pro+`)
- `webhook-product-scoping` / `webhook-payload-customization` — advanced webhook config (`pro+`)
- `license-key-issuance` / `license-revoked-webhook` — sell licensed products (`pro+`)
- `external-consent-banner` — switching to, or changing, the banner from your site (`consent_provider='external'`, `saveIntegrationsConfig`) (`pro+`). Rule P2: after Pro lapses the running mode keeps working, changing its settings needs Pro, going back to the Sellf banner is always allowed.

Resolution is DB-first (`license_keys` table) with env fallback (`SELLF_LICENSE_KEY`).

**Which keys sign the shop's own license** (`license/key-source.ts`, the only place). A production build
accepts the release file `license/platform-jwks.json` plus the publisher's fixed HTTPS address
(`DEFAULT_JWKS_URL`, so a new publisher key works without a new release) and the products
`sellf-registered`, `sellf-pro`, `sellf-business`. When the publisher does not answer, the panel and the
storefront both use the release file. Outside production `SELLF_PLATFORM_JWKS_URL`, `SELLF_JWKS_FALLBACK`
and `SELLF_LICENSE_PRODUCTS` override the address, add keys and replace the product list. Never read them
elsewhere and add no test switch in `src/`: a test on a production build sets `TEST_LICENSE_ISSUER_JWKS`
and preloads `tests/helpers/license-issuer-mock.mjs`, which answers the publisher's address (unit tests may
mock the key file instead). `tests/unit/license/publisher-keys-only.test.ts`.

**Revocation of the shop's own license.** The background refresh (`license/public-snapshot.ts`) asks the issuer's
revocation list (4-character hash prefix of `order`) and keeps the answer for an hour; `verifyPlatformLicenseToken`
reads it without network, saving a license (`save-config.ts`) asks at once. No answer or a broken one keeps the
last known result, and without one the license works. A revoked license in the panel gives way to a valid
`SELLF_LICENSE_KEY`. `features.ts` does not re-export the resolver: it would pull server code into the browser.

Payment CSV export reports missing registration (403, `license_required`) and the five-per-hour
limit (429, `rate_limited`) in the admin route's `code`. PaymentFilters uses v1 and reads
`error.details.reason[0]` to distinguish these from other refusals, including other 403s.
