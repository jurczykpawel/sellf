# Purchase attribution (where purchases came from)

Every order stores an **immutable source snapshot** (`public.purchase_attribution`, one row per
transaction, plus `kind='free'` rows for free grants). Rules:
no cookie consent → source only from the URL that opened the checkout; analytics consent → first
and last touch kept by the collector in the seller's own `localStorage`; ad click ids only with
marketing consent, erased after `attribution_settings.click_id_retention_days` (default 30);
partner coupons are the `affiliate` channel; small groups are never merged.

**Flow:** the collector (`src/lib/attribution/collect.ts`, one implementation serialized into the
embed loader and `gate.js` via `browser-script.ts`, used directly by React checkout forms via
`browser.ts`) sends `attribution` with every checkout request → the route normalizes it
(`normalize.ts`: untrusted labels, field-by-field validation, device from User-Agent, country from
`cf-ipcountry`; with `CLIENT_IP_HEADER=cf-connecting-ip` that header only, with another named header
`cf-ipcountry` is ignored, so the country is certain only behind the operator's own CDN) and stores it in `checkout_attribution` under every checkout reference
(`store.ts`: Stripe session / intent / subscription id and `sf_attr_ref` in Stripe + order
metadata; guest free signups under `free:<slug>:<HMAC-SHA256(APP_ENCRYPTION_KEY, email)>`) → the AFTER trigger
`snapshot_purchase_attribution` on `payment_transactions` copies it once when the order becomes a
purchase (completed / awaiting_payment / …), classifies the channel with
`classify_attribution_channel` (seller rules in `attribution_channel_rules`) and the row can then
only lose its click id (retention) or FK references (deletions). Initial collection and snapshotting are
best effort. Renewals copy the first checkout's source.

On Sellf's own Stripe Elements form, Pay calls `update-payment-metadata` before `checkout.confirm()`.
The service-only `refresh_checkout_consent` RPC updates the consent on all matching pending rows
(session and `sf_attr_ref`, or PaymentIntent and subscription id) together, clearing `click` below
marketing. With `none`, it also clears `first`, `sessions_count` and `first_seen_at`, keeping `last`
and setting `mode` to `url` when `last` exists or `none` otherwise. Increasing consent does not
restore cleared data. A failed write or no matching row
stops confirmation. Stripe Embedded Checkout on a seller's page captures consent at session creation.
Consent never travels in `sf_a`: the collector uses the level of its own page and keeps the link's
first touch, session count and click id only at that level. `attributionRequestContext(headers)` returns
`none` on the shop's own pages when the Sellf banner has no cookie; the two embed routes pass `'seller'`
so the page's declaration counts.

Orders paid outside Sellf (provider kind `external`, history import) get no automatic attribution row; the
history import writes the previous shop's source explicitly (same payload as `checkout_attribution`) through
`insert_purchase_attribution(…, p_created_at => placed_at)`, so it counts in the month of the purchase.

**Read paths (agents):** `GET /api/v1/analytics/attribution` (`analytics:read`, aggregates only,
major units, net of refunds; `days|from,to`, `touch`, `group_by`, `product_id`) backed by the RPC
`get_attribution_report`; `GET /api/v1/payments?embed=attribution` (`payments:read`, per order);
MCP tools `get_purchase_attribution` and `list_payments` (`embed=attribution`), generated from those routes;
`purchase.completed.attribution` webhook field (never the click id); admin "Source" box in payment
details (`AttributionSection`) and **Settings → Purchase sources** (`AttributionSettings`,
RPC `save_attribution_config`, audited).

Example — "where did the purchases of the last 3 days come from?":

```bash
curl -H "X-API-Key: $KEY" "$SELLF/api/v1/analytics/attribution?days=3"
# → rows: channel / source / medium / campaign / content / currency / orders / net …
```

Docs: `docs-site/src/content/docs/purchase-attribution.md` (+ `pl/`).
