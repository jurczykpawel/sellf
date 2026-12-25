# Storefront Template Snapshots

Per-product offers use `product_offer_config` and `product_offer_history`, keyed by
product UUID and `(product_id, revision)` respectively. They store presentation
only, outside product projections and the storefront singleton. Absent rows/null
publication and disabled publication are opted out; drafts never enable a public
page. Both JSON columns use the frozen `offerConfigSchema` and independent 100KiB
stored limits. `offer-repository.ts` accepts caller-authorized clients and returns
only published presentation for public use; callers must check canonical product
visibility/rights. History reads are product-scoped, descending and bounded.
`offer-lifecycle.ts` reuses issued template principals and independent READ/WRITE/ACTIVATE
scopes. `mutate_product_offer` locks the canonical product before lazy initialization;
revision zero is the unpublished baseline, and changes append history and audit atomically.
Publication accepts only a current saved-draft revision; rollback rechecks the frozen
offer grammar, local appearance rights and product visibility. Null rollback opts out.
The dashboard templates workspace offers name-based product selection and shares
SlotEditor, TemplateHistory and the inert `/template-preview/[revision]` page using
product context. Public `/offer/[slug]` renders only enabled published offers for active listed products,
using the shared route-bound offer-default recipe/section dispatcher. Product/price/window
reads remain authoritative; only published offer presentation uses bounded public caching.
Batched details routing runs after catalogue caches, using `/offer` for opted-in products
and `/p` otherwise; buy always reaches core checkout. Direct `/p` keeps RC purchase-in-place,
contextual redirects and buyer content. Local appearance rights are rechecked after caching;
expiry preserves enabled free presentation and stored copy.


The installed `storefront-c` entry composes the frozen author hero, biography,
product paths, projects, optional starters, compact catalogue, FAQ and closing.
It uses D-056 descriptors and its own confirmation plus Pro. Optional portrait
and project media IDs resolve existing public product covers by product UUID;
editor pickers show product names. Absent images are omitted, with no media store
or biography route. The additive C migration owns the current generated schema;
released Phase 1/A/B migrations remain unchanged.

The installed `storefront-b` entry composes the frozen search hero, six-product
featured grid, compact catalogue, optional starter, FAQ and catalogue closing.
It uses D-056 descriptors/anchored intent, bounded featured bindings, and its own
confirmation plus Pro. The additive C migration owns the current generated config
schema; released Phase 1 and A migrations remain unchanged.

The installed `storefront-a` entry composes the frozen Phase 2 offer-focus,
comparison and compact variants with the existing categories/starters/FAQ/closing.
Its default section order is anchored by descriptors; strict section intent permits optional visibility and declared variants while the catalogue remains required. Runtime schemas
adopt A from the frozen `base-schemas.ts`/`phase2-contracts.ts` grammar. The additive
C migration owns the current generated config schema; never regenerate released
Phase 1 SQL. See `docs/templates/phase2-contracts.md` for the adoption boundary.

`storefront_config` is a boolean-keyed singleton holding the current revision,
draft and published configuration. `storefront_config_history` retains complete
draft/published pairs by revision. Both start at revision 0 with the free default
selection; seller content and retained template settings live inside these JSON
snapshots. Draft and published values each have a 102400-byte stored UTF-8 limit;
revisions stay within JavaScript's safe integer range.

Section intent uses `overridesByTemplate.<template>.sections.<id>.visibility`
and `.variant`; the pre-release hidden/variants fields are not supported.
`section-descriptors.ts` supplies the finite wire domains, visibility defaults and
placement anchors. `effectiveLayout()` is the shared interpretation for rendering,
authoring and diagnostics. Reads accept unique known order subsets (≤32); draft
writers normalize explicit orders to complete resolved lists, including inactive
templates. Resetting order removes it to inherit defaults. The resolver release
gate enumerates every legacy order/visibility combination for default and D;
compatible additions must preserve every previously supported composition.

Server-only reads live in `src/lib/storefront-templates/repository.ts` and accept
caller-authorized Supabase clients. Public rendering uses the published-only
projection; private reads include the draft and bounded, descending history pages.
Reuse `validateConfig()` and `revisionSchema` when handling these snapshots.
`storefront_config_stored_bytes(jsonb)` supplies the authoritative stored size.
Private mutation primitives live in `src/lib/storefront-templates/mutations.ts`.
Obtain principals through its session/API-key verification functions; serialized
principal objects are not accepted. The service-only `mutate_storefront_config`
RPC locks the singleton and writes config/history/audit together. Template
READ/WRITE/ACTIVATE scopes are independent; existing keys retain their scopes.
The shared `lifecycle.ts` supplies private read/validate/diff/history and mutation
operations; `actions/storefront-templates.ts` supplies the session action. Draft,
reset and import authoring are admin-only but permit Pro selections and tokens
without activation rights. Publish/rollback check the local license snapshot,
resolver support, resolved contrast and bounded current public bindings before
the locked RPC. Publish accepts only a revision, never caller config. Resets
accept only declared fields and remove stored leaves; they preserve content.
Post-commit invalidation failure returns a warning without undoing publication.
HTTP API adapters remain later tasks.

Offline authoring uses `bun run template:check -- --config file --json` (or
`--recipe file`). `--mode publish --fixture file` checks supplied public bindings;
it does not attest live rights or publication readiness. `--print-schema config`
(or `recipe`) and `--capabilities` generate contracts from Zod/registry sources;
standalone JSON Schema files are not committed. `template:schema` targets the
current config block in the C migration and the offer snapshot schema. It validates
the frozen A/B and RC config/marketing blocks without rewriting them. The Phase 1
storefront block stays frozen;
released migration shapes must remain immutable. No renderer or instance connection
is needed for CLI checks.

SQL config and marketing validation uses the bounded internal JSON-Schema subset
validator (D-057), without a production `pg_jsonschema` dependency. The unreleased
A migration extends RC's subset with `minItems` and reviewed plain-label/HTTPS
patterns. Generators reject unsupported keywords, formats and patterns before
writing; reviewed translations live in `admin-panel/scripts/storefront-schema-subset.ts`.
`supabase/tests/jsonschema-regression.py --phase2 --prepare`, then `--phase2 --rpc`
and `--phase2 --parity` prove all nine migrations through the real non-superuser
service_role HTTP RPC on disposable `sellf-p2d057` (55440–55449), then install the
reference extension solely for corpus parity. The default profile retains RC's
`sellf-rcjson` regression. Keep the adversarial corpus and reference version gate.
Depth, shared node budget and stored-byte bounds remain unchanged; generic helpers
are service-only. The pure fixed-schema marketing wrapper permits all authenticated
roles so authenticated admin product writes under RLS can invoke its CHECK.

Public catalogue inputs live in `src/lib/storefront-templates/catalogue.ts`.
They accept caller-authorized service clients and use service-only, bounded
read RPCs; public route callers must apply application rate limits. Pages use
canonical product names in both locales, fixed `created_at DESC, id ASC` keysets,
and filter-bound cursors. Default groups have independent cursors (24 per group,
72 total); product/category bindings are batched and starter order is retained.
Neutral first catalogue pages use `boundedPublicRead`, keyed by locale, group, fixed sort version and page size. One indexed aggregate supplies the next active/listed availability or sale boundary, including products absent from the page. Arbitrary search, filters, cursor pages and bindings remain uncached. Public page renders have no application limiter; the catalogue API limits each bounded batch interaction once. Public
config, shop config and product-by-slug reads reuse `boundedPublicRead`: tagged entries
carry the original read time and an absolute deadline (at most 60 seconds, clipped
to product availability/sale boundaries). Expired/cache-failed reads fall back to
authoritative reads or unavailable results. Optional shop Redis stores the same
envelope/deadline; it cannot renew the age. Only explicit public projections enter
these caches; rights, access, drafts and request identity stay outside.

Public `/` and `/store` share `PublicStorefrontPage` and the published-only,
read-only `loadPublicStorefront` orchestrator. `resolveSelection` expands
registered recipes and retained active overrides; `resolvePresentation` supplies
concrete public section props to `StorefrontComposition`. Callers pass a digest of
the public model as `renderKey` so replaced snapshots reset catalogue state.
The core caller must
supply current allowed template IDs; absent grants permit only free default. Public appearance is resolved by `public-theme.ts` from core defaults, the effective
registry entry and strict partial seller overrides. `loadPublicStorefront` reuses
its published read; appearance and leaf origins stay outside section props.
`PublicThemeShell` maps approved variables before hydration; `/p/[slug]`,
`/checkout/[slug]`, `/login`, `/terms` and `/privacy` use the protected subset through
`loadProtectedThemeData`. Other routes and dashboard chrome retain core branding.
Core theme preference controls mode, including CSS system fallback without scripts.
Both storefront and protected selection obtain allowed template IDs from the current
local platform tier snapshot. `license/public-snapshot.ts` refreshes this snapshot
in the Node instrumentation background scheduler every 30 seconds. Remote JWKS
refresh runs at startup and every 12 hours; an unknown local key ID can trigger
an earlier attempt at most once per hour (failed attempts count). Public readers
perform no licensing network or database requests. Unknown/cold/older-than-60-second
snapshots resolve free, and credential expiry clamps the lifetime exactly. A
failed database read retains the previous tier only until its existing deadline. The
release-shipped `license/platform-jwks.json` is the platform JWKS snapshot fetched
from the existing platform endpoint on 2026-10-16; refresh it from that endpoint
when preparing releases. Background-refreshed keys from that endpoint supplement it
(key sources: [license-tiers.md](license-tiers.md)). Admin license verification retains its existing resolver.
Template selection, seller token customization and watermark removal use separate
feature checks. Mutation preflight checks session/key scope before platform reads,
then validates the stored candidate before creating the mutation client;
activation requires current template/theme rights even for unchanged overrides.
The locked RPC revision check protects the preflight snapshot. The dashboard
templates editor includes appearance controls with resolved origins,
contrast feedback and revision-bound leaf resets. Its explicit legacy import reads
`data/active-theme.json` without runtime file writes and records its original byte
length and SHA-256 in the shared legacy-import revision's atomic audit metadata. Nonzero legacy-import history
prevents repeated conversion; existing overrides win and subsequent public appearance
edits write only configuration snapshots. Public cache deadlines and post-commit
product/taxonomy invalidation bound freshness.
Private previews use `preparePreview` with an issued READ principal and a current
stored draft revision. `/template-preview/[revision]` is a dynamic session-admin
page outside the locale session layout. Proxy sets no-store/noindex, locale and
a script-blocking CSP; the composition is inert server-rendered HTML using normal
same-origin Next CSS and the shared core fonts. Its URL lease expires after ten
minutes; stale revisions are rejected before and after preparing the model.
There is no compilation, loopback request or HTML/CSS extraction. The scoped
`/api/v1/templates` routes reuse the lifecycle with independent READ,
WRITE and ACTIVATE grants and a streaming 131072-byte envelope; raw config values
retain their separate 102400-byte limit. Preview POST returns typed metadata plus
`previewPath` for this same page; callers send their READ key in Authorization or
X-API-Key headers on page requests, never in the URL. Session callers retain origin
checks. Each preview page request reauthenticates and checks the draft revision and
ten-minute lease; there is no portable HTML adapter. History delegates diff/rollback
to the
lifecycle; publishing an older draft first shows its diff and explicitly confirms
replacement of the current draft. A failed publish reports the saved-draft state.
TaskNav and Catalogue share target-scoped filter/state events; URL search/category
fallbacks use the same bounded initial loaders. Public content renders during auth
initialization; only empty-shop onboarding depends on the resolved admin session.

Template credentials are separate from presentation snapshots in `template_credentials`.
Replacing a key whose state is `valid` takes `templates:activate` (checked in `save_template_credential`, under the
row lock); adding or replacing any other key takes `templates:write`.
The server-only `template-credentials.ts` repository reuses issued template principals,
independent READ/WRITE scopes and APP_ENCRYPTION_KEY encryption. Its service-only
`save_template_credential` RPC rechecks the actor/key and writes the credential plus
status-only audit metadata atomically. Saving resets verification to `unknown`;
status readers return only template ID, state and verification time. `/api/v1/templates/licenses` GET/POST exposes status/entry with independent READ/WRITE
permissions and a 16384-byte streamed request bound. Over MCP, `get_template_licenses` is a
generated tool; saving a key (`save_template_license`) is excluded from MCP. Saving never publishes.
Node instrumentation refreshes the separate template snapshot every 30 seconds.
Public readers perform no credential/database/issuer I/O and combine fresh key grants
with the independent local platform tier. Confirmations expire within 60 seconds or
at credential expiry; failed refreshes retain only the original deadline. The
service-only `record_template_credential_status` RPC compares the encrypted value,
retains confirmed revocation and audits status atomically. Replacing a key clears
its local grant and resets stored status to unknown.
`SELLF_TEMPLATE_LICENSE_POLICIES` is a server-only operator JSON array (empty by
default): each strict policy contains templateId, saleProductId, issuerId,
trustedKeyIds, edition, productionHost, equivalentHosts, keys (`kid`, `issuerId`,
`pem` for pinned P-256 public keys), and an HTTPS revocationUrl using the existing
seller/prefix `order_hashes` protocol. No submitted key supplies trust anchors or
endpoints. Unknown policies/keys cannot activate. Q2 still blocks real sale pins;
synthetic fixtures grant no shipped A/B/C entry. Key rotation requires reviewed
operator pins; background revocation requests use bounded bodies/timeouts.

## History retention

Trigger `trim_template_history` (both history tables, saving transaction) keeps the newest 50 `draft`/`reset` rows (offers: per product); `publish`, `rollback`, `legacy-import` and rows named in `restored_from` stay.
