---
title: "REST API v1"
description: "Sellf provides a full REST API for managing products, users, payments, refunds, coupons, webhooks, and more. Admin API endpoints are under /api/v1/."
---

Sellf provides a full REST API for managing products, users, payments, refunds, coupons, webhooks, and more. Admin API endpoints are under `/api/v1/`.

Invalid bank transfer fields return HTTP 400 with a list of messages per field in `error.details`, and unknown v1 endpoints return HTTP 404 with `NOT_FOUND` in JSON.

For Claude Code, Claude Desktop, Codex and Cursor setup with scoped keys and tested recipes, see [Connect your AI agent](/connect-ai-agent/).

**Base URL:** `https://your-domain.com/api/v1`

**Features:**
- 60+ endpoints covering all admin operations
- Fine-grained API keys with per-area permission scopes
- Zero-downtime key rotation with grace period
- Per-key rate limiting (1–1000 req/min)
- Cursor-based pagination
- OpenAPI 3.1 description at `/api/v1/openapi.json` (see [API description for agents](#api-description-for-agents))

Customer checkout, embedded checkout, Stripe webhook, waitlist signup, and subscription self-service routes live outside `/api/v1` because they use browser sessions, public tokens, or Stripe signatures instead of API keys.

---

## API description for agents

Every instance publishes a machine-readable description of this API:

```
GET https://your-domain.com/api/v1/openapi.json
```

It is OpenAPI 3.1, public (no key needed), contains no data or secrets, and is cached for five minutes (`ETag` supported). Point an agent or code generator at it instead of copying endpoint lists:

- each operation has a stable `operationId` (e.g. `create_product`, `update_offer_draft`, `publish_template`) and belongs to a group (`tags`) with a short description;
- `x-required-scope` names the API key scope the operation needs; calls use `Authorization: Bearer sf_live_...`;
- request bodies and responses for products, product offers and storefront templates are full JSON Schemas generated from the same validators the server uses; other groups document parameters, and bodies where a validator exists;
- `x-mcp: { exclude: true }` marks operations an agent should not call (key management, CSV export, the description itself).

The built-in MCP endpoint `/api/mcp` is generated from this description: one tool per operation the key may call, or `?mode=compact` for search + call. An operation that reads a header, such as `Idempotency-Key` on `refund_payment`, takes it as an argument of the same name (since 2026.12.2). See [Connect your AI agent](/connect-ai-agent/).

The description is generated from one registry in the code. A CI test fails when a route has no entry there, or when the documented scope or query parameters differ from what the route checks, so the file stays in step with the release you run. The API section of `/llms.txt` (on your instance and on docs.sellf.app) is generated from the same registry: agent instructions, group descriptions and one line per operation (method, path, `operationId`, scope, summary).

On your Sellf instance, request `/llms.txt` directly, without a language prefix. It is a public plain-text file, like `/robots.txt`, and keeps the same security headers. Files shipped in `public/`, including `/auth-email-templates/*.html`, `/gate-examples/*.html` and `/vendor/` assets, are also served at their original paths without language routing. Application resources such as `/embed/v1/checkout.js`, `/sitemap.xml` and `/api/v1/openapi.json` also keep their original paths without language prefixes. Application pages such as `/pl/login` keep their language routing and session handling.

---

## Quick Start

**1. Create an API key** in Settings → API Keys.

**2. Make your first request:**

```bash
curl https://your-domain.com/api/v1/products \
  -H "Authorization: Bearer sf_live_your_key_here"
```

**3. Response:**

```json
{
  "data": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "name": "My Product",
      "slug": "my-product",
      "price": 29,
      "currency": "USD",
      "is_active": true
    }
  ],
  "pagination": {
    "cursor": null,
    "next_cursor": "eyJpZCI6Ii4uLiJ9",
    "has_more": true,
    "limit": 20
  }
}
```

---

## Amount units in v1

Units are part of the v1 contract and are not converted automatically. **Major units** mean `49.99` = 49.99 PLN/USD; **minor units** mean `4999` = 49.99 PLN/USD. Interpret minor units using the currency's exponent (for example, JPY has no decimal places). Averages may contain fractions of a minor unit.

All paths below are relative to `/api/v1`. Units apply to both input and output where applicable.

| Endpoint | Fields | Unit |
|---|---|---|
| `GET/POST /products`, `GET/PATCH /products/{id}` | `price`, `sale_price`, `recurring_price`, `custom_price_min`, each `custom_price_presets` entry | Major |
| `GET/POST /order-bumps`, `GET/PATCH /order-bumps/{id}` | `bump_price`, nested product prices | Major |
| `GET/PUT /products/{id}/oto` | `discount_value`, `downsell_discount_value` | Major when the corresponding discount type is `fixed`; percentage points when `percentage` (`25` = 25%) |
| `GET/PUT /products/{id}/cocreator` | `rule.fixed_minor` / `cocreator.fixed_minor` (decimal string); `percentage_bps` | Minor; `percentage_bps` in basis points (`1000` = 10%) |
| `GET/POST /coupons`, `GET/PATCH /coupons/{id}` | `discount_value` | Major for `fixed`; percentage points for `percentage` |
| `GET /coupons/{id}/stats` | `summary.total_discount_amount`, `summary.total_discount_by_currency[].amount`, redemption `discount_amount`, `daily_usage[].amount`, `daily_usage[].amount_by_currency[].amount`, `usage_by_product[].amount`, `usage_by_product[].amount_by_currency[].amount` | Major |
| `GET /payments`, `GET /payments/{id}`, `PATCH /payments/{id}` | `amount`, `refunded_amount`, `refund.amount`, `net_total`, `tax_total` where returned | Minor |
| `GET /payments` | `line_items[].unit_price`, `line_items[].total_price` | Major |
| `GET /payments` | `line_items[].net_amount`, `line_items[].tax_amount` | Minor |
| `GET /payments/{id}` | `product.price` | Major |
| `POST /payments/export` | CSV amount, refunded amount, net total, tax total | Major (since 2026.10.7; headers end with `(major units)`, dot as decimal separator; zero-decimal currencies such as JPY are whole units). Before 2026.10.7 the CSV used minor units |
| `POST /payments/{id}/refund` | Request `amount`, response `amount` and `refunded_amount` where returned | Minor; request amount must be an integer |
| `GET /payments/stats` | Revenue/refund amounts, averages and currency breakdown amounts | Minor |
| `POST /payments/{id}/mark-paid` | Request `amount` | Minor |
| `GET /payments/{id}/late-transfer-preview` | `amount` | Minor; `unitPrice` and `unitPriceToday` major |
| `GET /analytics/dashboard` | `revenue.*` amounts, `refunds.total_refunded`, `recent_activity[].revenue` | Minor |
| `GET /analytics/revenue` | Summary amounts including `average_order_value`, breakdown revenue, comparison revenue and currency breakdown amounts | Minor |
| `GET /analytics/top-products` | `revenue`, `average_price`, summary revenue and currency breakdown revenue | Minor |
| `GET /analytics/top-products` | `current_price` | Major |
| `GET /refund-requests`, `GET/PATCH /refund-requests/{id}` | `requested_amount`, nested transaction `amount`, refund amounts where returned | Minor |
| `GET /users`, `GET /users/{id}`, access endpoints | Nested product prices | Major |

Revenue fields in payment statistics and analytics are **gross amounts less refunds** for completed and partially refunded orders. `net_revenue` is the same retained amount. Refund totals are reported separately; do not subtract them from revenue again. These period summaries use UTC calendar boundaries. CSV keeps the original amount and refunded amount separately: subtract the latter to reconcile retained revenue.

Counts, durations, VAT rates, percentage discounts and percentage changes are not monetary amounts. Cross-currency totals are arithmetic sums, not currency conversions: use currency breakdowns where available. Do not treat a product price as a payment amount without explicitly converting units.

## Product input compatibility

For `POST /products` and `PATCH /products/{id}`, v1 ignores unknown top-level product fields, including read-only fields copied from a response. They are not persisted. Invalid values for recognized fields return HTTP **400** (`VALIDATION_ERROR`).

Product responses include `sales_mode` and `stripe_tax_code`. If you omit `sales_mode` on creation, the API saves `direct` even when the shop suggests another mode. A PATCH leaves omitted fields unchanged.

The `managed` mode is reserved for Stripe via Link. Enable [Managed Payments](/payment-mode/) in **Settings → Payments** and set a tax-inclusive price. The API rejects a switch to `managed` while the shop has it disabled. It requires a supported Stripe tax code from the product editor (`txcd_` followed by eight digits) and a one-time product without events, custom pricing or traditional bank transfers. For `direct`, the code can be `null`. An order bump must use the same payment mode as its main product. A mismatch returns HTTP **400**. Saving a product that Managed Payments cannot sell (a subscription, event, custom price, bank transfer or a net price with VAT) returns HTTP **400** (`VALIDATION_ERROR`) with the reason under `sales_mode`. A PATCH is checked only when it touches `sales_mode`, `product_type`, `allow_custom_price`, `event_mode`, `price_includes_vat`, `vat_rate` or `checkout_profile`, so you can still rename or disable a product saved earlier, or set it back to `direct`.

`sale_price` must be lower than `price`: otherwise `POST` and `PATCH` return HTTP **400** (`VALIDATION_ERROR`) with `error.details.sale_price`. The rule does not apply to subscriptions, events (`event_mode`) or own-amount products (`allow_custom_price`), which are not sold at either price. A PATCH is checked only when it touches `price`, `sale_price`, `product_type`, `event_mode` or `allow_custom_price`, so you can still rename or disable a product saved earlier; `sale_price: null` removes the promotion.

These legacy fields are recognized and validated but **ignored**, because they have no product database columns:

| Field | Legacy accepted value | Persisted alternative |
|---|---|---|
| `custom_price_label` | String, max 80 characters | None |
| `tip_icon` | String, max 8 characters | `icon` for the product icon |
| `suggested_amounts` | Up to 20 nonnegative numbers | `custom_price_presets` (major units) |
| `min_amount` | Nonnegative number or null | `custom_price_min` (major units; nonnegative number) |
| `metadata` | Object | None; payment metadata is a separate contract |

These are not aliases: v1 does not map them to the alternative fields, store them or return them. MCP tools are generated from the same validator, so their schema lists these legacy fields too; they are accepted and ignored in the same way. This keeps existing v1 callers compatible without forwarding unsupported columns to storage.

Subscription billing fields (`recurring_price`, `billing_interval`, `billing_interval_count` other than 1, `trial_days` other than 0) need `"product_type": "subscription"`. On `POST`, or with `product_type: "one_time"`, they return **400** naming each field (`recurring_price requires product_type 'subscription'`). Sellf does not infer the type, so a one-time product is never created by accident from a subscription payload.

`categories`, `tags` and `bundleItemIds` are supported relation inputs, handled separately from the product row. They are not unknown fields. Other endpoints have their own validation rules.

---

## Authentication

Two methods are supported:

### API Key (recommended for integrations)

Pass the key in the `Authorization` header:

```bash
curl https://your-domain.com/api/v1/products \
  -H "Authorization: Bearer sf_live_a1b2c3d4..."
```

Or use the `X-API-Key` header:

```bash
curl https://your-domain.com/api/v1/products \
  -H "X-API-Key: sf_live_a1b2c3d4..."
```

### Session (admin panel)

The admin panel uses HTTP-only session cookies (Supabase Auth). Session auth grants full access to all endpoints to
admins. A signed-in user without admin rights who sends no API key gets `403 FORBIDDEN` (before 2026.12.2: `401
UNAUTHORIZED`); `401` is reserved for callers who are not signed in or whose key is missing or invalid.

### Error responses

| HTTP Status | Error Code | Meaning |
|-------------|------------|---------|
| 401 | `UNAUTHORIZED` | No authentication provided |
| 401 | `INVALID_TOKEN` | Key is invalid, expired, or revoked |
| 403 | `FORBIDDEN` | Key lacks required scope, or a signed-in session without admin rights |
| 429 | `RATE_LIMITED` | Too many requests |

---

## API Keys

### Key format

| Prefix | Environment | Example |
|--------|-------------|---------|
| `sf_live_` | Production | `sf_live_a1b2c3d4e5f6...` (72 chars total) |
| `sf_test_` | Testing | `sf_test_a1b2c3d4e5f6...` (72 chars total) |

### Security

- Keys are **SHA-256 hashed** before storage — plaintext is never saved
- The full key is returned **only once** at creation time
- Hash comparison uses **timing-safe comparison** to prevent timing attacks
- The `key_prefix` (first 12 chars) is stored for display: `sf_live_a1b2`

### Creating a key

```bash
curl -X POST https://your-domain.com/api/v1/api-keys \
  -H "Cookie: <session>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "CI/CD Pipeline",
    "scopes": ["products:read", "products:write"],
    "rate_limit_per_minute": 120
  }'
```

Response (key shown only once):

```json
{
  "data": {
    "id": "...",
    "name": "CI/CD Pipeline",
    "key": "sf_live_a1b2c3d4e5f6...",
    "key_prefix": "sf_live_a1b2",
    "scopes": ["products:read", "products:write"],
    "rate_limit_per_minute": 120,
    "created_at": "2026-02-28T12:00:00Z"
  }
}
```

> **Note:** API key management endpoints (`/api/v1/api-keys/*`) require session auth — you cannot create keys using another key.

---

### Choosing permissions

A key is created with the permissions you choose. In the panel at least one box must be checked; over the API an empty `scopes` list is refused with 400, and omitting the field gives full access. If a rotation cannot deactivate the old key, the panel says that it still works: revoke it in the list.

With narrow keys: `GET /products/{id}/deletion-impact` returns the counts with `products:write`, and only `hasHistory` with `products:read`; `GET /products/{id}/offer/config` returns `productName` and `productSlug` with `products:read` (or a panel session).

**CSV exports** (payments, participants, the product list) hold text only: a value that would start a spreadsheet formula, also after a semicolon, tab or line break inside it, gets a leading apostrophe.

## Scopes & Permissions

Each API key has a `scopes` array that controls what it can access.

### Available scopes

| Scope | Description |
|-------|-------------|
| `products:read` | View products |
| `products:write` | Create, update, delete products |
| `users:read` | View users and access records |
| `users:write` | Manage user access (grant, revoke, extend) |
| `coupons:read` | View coupons |
| `coupons:write` | Create, update, delete coupons |
| `analytics:read` | View analytics and reports (aggregates only) |
| `payments:read` | View payment transactions and export them as CSV |
| `payments:write` | Add order notes, book and cancel bank transfers, set co-creator shares (together with `products:write`) |
| `payments:refund` | Refund payments |
| `webhooks:read` | View webhook configuration and delivery status (delivery bodies also need `users:read` or `payments:read`) |
| `webhooks:write` | Manage webhooks (create, update, delete, test), which send buyer data to the address you set |
| `integrations:read` | Read tracking and consent integrations (no secrets) |
| `integrations:write` | Manage tracking and consent integrations. Setting `umami_script_url`, `umami_website_id`, `gtm_container_id`, `gtm_server_container_url`, `facebook_pixel_id`, `ga4_measurement_id`, `google_ads_conversion_id` or `external_consent` needs a key with full access |
| `refund-requests:read` | View refund requests (the buyer and the order id also need `users:read` or `payments:read`) |
| `refund-requests:write` | Process refund requests |
| `system:read` | View system status, update info and checkout settings |
| `system:write` | Switch maintenance mode, change checkout settings, start an upgrade |
| `licenses:read` | List issued licenses and read one license (Pro); the buyer and the token also need `users:read` or `payments:read` |
| `licenses:write` | Issue and revoke licenses (Pro) |
| `imports:read` | List history import batches, their report and item results |
| `imports:write` | Import customers, orders and access from another shop (creates accounts without email) |
| `*` | Full access to all resources |

Storefront templates use `templates:read`, `templates:write` (drafts and adding a template key) and `templates:activate` (publish, restore and, from 2026.12.6, replacing a template key that currently works; without it the request answers `403`).

Keys created before 2026.12.2 keep the scopes they were created with, so a full-access key from before does not get `imports:read` or `imports:write`: create a new key with them. A history import creates accounts and revenue, so it is never granted by accident.

### Write implies read

A key with `products:write` automatically has `products:read` permission. You don't need to include both.

### Buyer data

Buyer e-mails and order ids need `users:read` or `payments:read` (the write scopes include them). Without one of these the fields stay in the response as `null`:

| Endpoint | Fields |
|----------|--------|
| `GET /coupons/{id}/stats` | `recent_redemptions[].customer_email`, `recent_redemptions[].transaction_id` |
| `GET/POST /coupons`, `GET/PATCH /coupons/{id}` | `name`, `allowed_emails`, `source_transaction_id` of one-time-offer coupons (`is_oto_coupon: true`). `search` then matches names, and `sort=name` lists, only the coupons you created |
| `GET /imports/{id}` | `revert_blockers[].email` is left out |
| `POST /imports/{id}/revert` (`409`) | `details.blockers[].email` is left out |
| `GET /products/{id}/cocreator` | `cocreator.email` |
| `GET /licenses`, `GET /licenses/{id}` | `email`, `order` and, in details only, `token` (the signed token contains the buyer's e-mail and order) |
| `GET /refund-requests`, `GET /refund-requests/{id}` | `customer_email`, `transaction_id`, `transaction.id`, `transaction.customer_email`, `transaction.stripe_payment_intent_id` |

Such a key also cannot save a product whose thank-you redirect goes to another site with `pass_params_to_redirect` on: changing either field to that result returns **403**.

### Presets

Common scope combinations for quick setup:

| Preset | Scopes | Use case |
|--------|--------|----------|
| **Full Access** | `*` | Integrations that explicitly need every permission |
| **Read Only** | All `:read` scopes | Dashboards, BI tools, reporting |
| **Analytics** | `analytics:read` | Revenue dashboards (aggregates only — add `payments:read` for individual transactions) |
| **Support** | `products:read`, `users:read`, `coupons:read` | Customer support team |

---

## Key Rotation

Rotate keys with zero downtime using a grace period:

```bash
curl -X POST https://your-domain.com/api/v1/api-keys/{id}/rotate \
  -H "Cookie: <session>" \
  -H "Content-Type: application/json" \
  -d '{ "grace_period_hours": 24 }'
```

During the grace period (0–168 hours, default 24):
- The **new key** is active immediately
- The **old key** continues to work until the grace period expires
- The new key inherits all scopes from the old key

This allows you to update your integration without any downtime.

---

## Rate Limiting

Each API key has a configurable rate limit (default: 60 requests/minute, range: 1–1000).

When exceeded, the API returns:

```json
{
  "error": {
    "code": "RATE_LIMITED",
    "message": "Rate limit exceeded. Maximum 60 requests per minute."
  }
}
```

HTTP status: **429 Too Many Requests**

**Limit per IP address.** All API requests sent from one IP address share a limit of **60 per minute**, whichever keys
they use. Over it the API answers `429 RATE_LIMITED` with the message "Too many API key verification attempts. Try again
in a minute." A key limit above 60 therefore helps only when the requests come from several addresses. For larger jobs,
spread the requests over time and wait a minute after a 429.

**Refund limit.** On top of the key limit, each admin (an API key counts as its owner) can make at most **10 refunds
per hour** through `POST /payments/{id}/refund` and by approving refund requests with `PATCH /refund-requests/{id}`
(from 2026.12.2). The API limit resets at the top of each hour, so you can make 10 refunds just before the hour and another 10 just after it. Refunds an admin makes in the Sellf panel (refund button, approving a refund request, and the panel's own
`POST /api/admin/payments/refund` with the admin's session) have their own limit of **50 per hour**; over it the panel says how many minutes to wait. Only refunds that are made count: a replay
(`idempotent_replay: true`), a refused request (`400`) or a conflict (`409`) does not use the limit (before 2026.12.2
every request counted). Over the limit the request refunds nothing and answers `429 RATE_LIMITED` with a `Retry-After`
header (seconds until the limit admits a refund again). An approval refused by the limit leaves the request `pending`
(`details.reason: ["rate_limited"]`).

---

## Response Format

### Success

```json
{
  "data": { ... }
}
```

### Success (paginated)

```json
{
  "data": [ ... ],
  "pagination": {
    "cursor": "eyJpZCI6Ii4uLiJ9",
    "next_cursor": "eyJpZCI6Ii4uLiJ9",
    "has_more": true,
    "limit": 20
  }
}
```

### Error

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid input",
    "details": {
      "name": ["Name is required"],
      "price": ["Price must be positive"]
    }
  }
}
```

### Error codes

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `UNAUTHORIZED` | 401 | No authentication provided |
| `INVALID_TOKEN` | 401 | Invalid, expired, or revoked key |
| `FORBIDDEN` | 403 | Missing required scope, or signed in without admin rights |
| `VALIDATION_ERROR` | 400 | Input validation failed |
| `INVALID_INPUT` | 400 | Malformed request body |
| `NOT_FOUND` | 404 | Resource not found |
| `CONFLICT` | 409 | Resource conflict |
| `ALREADY_EXISTS` | 409 | Duplicate resource |
| `RATE_LIMITED` | 429 | Rate limit exceeded |
| `INTERNAL_ERROR` | 500 | Server error |
| `SERVICE_UNAVAILABLE` | 503 | Service temporarily unavailable |

A request body is a JSON object. Endpoints that read a body answer `400` to a body that is not one (a bare number,
an array, a string, `null`), as they do to invalid JSON, and change nothing.

---

## Pagination

All list endpoints use **cursor-based pagination**.

| Parameter | Default | Description |
|-----------|---------|-------------|
| `limit` | 20 | Items per page (max 100) |
| `cursor` | — | Cursor from `next_cursor` of previous response |
| `search` | — | Search query (where supported). Spaces around it are ignored; a blank value means no filter |
| `sort_by` | varies | Sort field |
| `sort_order` | `desc` | `asc` or `desc` |

Example:

```bash
# First page
curl ".../api/v1/products?limit=10"

# Next page (use next_cursor from previous response)
curl ".../api/v1/products?limit=10&cursor=eyJpZCI6Ii4uLiJ9"
```

---

## Endpoints

All endpoints are prefixed with `/api/v1`. Every endpoint also supports `OPTIONS` for CORS preflight.

### Products

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/products` | `products:read` | List products |
| POST | `/products` | `products:write` | Create product |
| GET | `/products/{id}` | `products:read` | Get product |
| PATCH | `/products/{id}` | `products:write` | Update product |
| DELETE | `/products/{id}` | `products:write` | Delete product (archives it when it has orders, see below) |
| DELETE | `/products/{id}?permanent=true` | `products:write` | Delete an archived product permanently |
| POST | `/products/{id}/restore` | `products:write` | Restore an archived product (stays inactive) |
| GET | `/products/{id}/deletion-impact` | `products:read` | What a delete would affect |
| GET | `/products/{id}/oto` | `products:read` | Get one-time offer config |
| PUT | `/products/{id}/oto` | `products:write` | Set one-time offer |
| DELETE | `/products/{id}/oto` | `products:write` | Remove one-time offer |
| GET | `/products/{id}/cocreator` | `products:read` | Read the co-creator and their share |
| PUT | `/products/{id}/cocreator` | `products:write` + `payments:write` | Assign a co-creator or change the share |
| DELETE | `/products/{id}/cocreator` | `products:write` + `payments:write` | Remove the co-creator from future purchases |

### Course and product version

A product with `content_delivery_type: "content"` can have a course: sections, lessons and materials. Each material belongs to one lesson; `content_items` stays flat, in course order.

| Endpoint | Scopes | Answer |
|---|---|---|
| `GET /products/{id}/course` | `products:read` | `updated_at`, `sections` (`[]` without a course) and every material, also inactive, as `id`, `title`, `type`, `is_active`, `order` |
| `PATCH /products/{id}/course` | `products:write` (includes read) | new `updated_at` and the numbers of `sections`, `lessons`, `items` |

The `PATCH` body is `expected_updated_at` (copy the text from the last answer) and 1–100 `ops`, applied in order. One refused operation saves nothing. Add one lesson to the end of a section:

```bash
curl -X PATCH https://your-domain.com/api/v1/products/PRODUCT_UUID/course \
  -H "Authorization: Bearer sf_live_REPLACE" -H "Content-Type: application/json" \
  -d '{"expected_updated_at":"2026-05-04T10:00:00.123456+00:00","ops":[
    {"op":"add_lesson","section_id":"basics","before_id":null,
     "lesson":{"id":"palette","title":"Colour palette","item_ids":["video-10"]},
     "items":[{"id":"video-10","type":"video_embed","title":"Choosing colours","is_active":true,
               "config":{"embed_url":"https://youtu.be/AbC123xYz_0"}}]}]}'
```

Operations: `organize` (turns a plain list into a course: `sections` and `item_titles`), `add_section`, `rename_section`, `add_lesson`, `rename_lesson`, `add_item`, `edit_item`, `move_section`, `move_lesson`, `move_item`, `remove_item`, `remove_lesson`, `remove_section` (empty ones only; the last section goes with `flatten`) and `flatten` (alone; removes the layout and keeps the materials). After the last operation every lesson must have a material. The fields of each are in `/api/v1/openapi.json`.

| Status | Meaning |
|---|---|
| 400 | `error.details` names the field, for example `ops.0.lesson.item_ids.1: ["unknown_item"]` |
| 404 | no such product |
| 409 | `error.details.reason[0]` is `stale_product` (`error.details.updated_at[0]` may hold the current version) or `not_content_delivery` (check the product's delivery type first) |
| 413 | request body over 1 MiB (the course itself may take up to 768 KiB, above that 400) |

In the panel, a save of a product that changed while it was being edited is refused, a message says so, and what was typed stays in the form.

**After 409 `stale_product` or a lost answer:** read the course again. It lists materials without their content, so compare texts and links with `content_config` from `GET /products/{id}`. If your change is already there, stop. Otherwise compare what you wanted to change with your earlier read, and send again with the new `updated_at` only what does not overwrite the newer work. Never resend blindly.

`PATCH /products/{id}` takes the same `expected_updated_at` and answers the same 409. Without it, a change of a course's `content_config` or of the renewal settings returns **400** (`error.details.expected_updated_at`); other fields save as before. A `content_config` without the `sections` key never removes the layout (**400**, `error.details["content_config.sections"]`). To remove it, run `flatten`, or send the whole `content_config` with `"sections": []` and the current `expected_updated_at`; the stored product then has no `sections` key. A course product stays on content delivery until the layout is removed.

### Access renewal after expiry

Use `POST /products` or `PATCH /products/{id}` to configure paid renewal. Read the settings with `GET /products/{id}`.
The MCP tools are `create_product`, `update_product` and `get_product`. These settings are private to the seller.

For example, a free recording has 30 days of access and its sale has ended. To allow a previous buyer to renew for
49 PLN for another 30 days, copy the exact `updated_at` from the last read into the PATCH body.

```json
{
  "expected_updated_at": "2026-05-04T10:00:00.123456+00:00",
  "renewal_enabled": true,
  "renewal_price": 49,
  "renewal_duration_days": null,
  "renewal_after_sale": true
}
```

Both switches default to `false`. Both overrides default to `null`. Send `null` to restore the current product price
(including an active sale) or the default period (`auto_grant_duration_days`). The price uses major currency units,
must meet the currency minimum and precision, and cannot exceed 99,999,999. A free product needs a paid
`renewal_price`. Both the default and any override must be 1–3650 days. Without an override, a saved `sale_price` must
also meet these limits, even when the sale has ended or sold out. While a free product is still on sale, buyers claim
it for free and no renewal is offered. A period from an unpaid bank transfer alone does not qualify.

Use a one-time product with a fixed price. Events, subscriptions, tips, buyer-set prices, whole bundles and checkout
profiles with multiple units or participants are excluded. A bundle component can qualify through its own expired access.
Only the confirmed account that held the access can qualify. Revocation or an open dispute prevents renewal.
`renewal_after_sale` only lifts the `available_until` limit. The product must be active, unarchived and past its start date.

PATCH requires `expected_updated_at` for any of the four settings. A missing version returns **400**, a stale one **409**.
Sellf checks the resulting product even when only the base price, currency or duration changes. An invalid combination
returns **400** with the field name in `error.details`. Setting `renewal_enabled` to `false` leaves saved overrides inactive.

### Deleting products and the archive

In the panel, open **Products** and select the **Archive** filter to see retired offers. Removing a product with history archives it. Restoring leaves it inactive; review its settings and enable sales separately. Buyers keep their granted access. To enable a restored product, click **Inactive** in its product-list row, or focus that button and press Enter.

Orders, invoices and licenses are never deleted together with a product.

A product used as a component of an **active bundle** cannot be archived or deleted, including permanently from the archive.
The panel names the containing bundles and disables confirmation; API DELETE returns **409 CONFLICT** with their names.
First remove the component from those bundles explicitly.
A component of an **archived bundle** can be archived: the bundle keeps its composition for its buyers, so Delete moves the component to the archive even when it has no sales. Deleting it permanently stays refused (**409**) until you restore the component, then that bundle, and remove the component from it. Restoring a bundle whose components are archived returns **409** `CONFLICT` with `error.details.code: ["bundle_components_archived"]` and the component names in the message and in `error.details.components`; the panel names them too. A refused operation leaves the product and bundle contents unchanged.
Archived products cannot be added to a bundle (including through `bundleItemIds`); restore the component first. Invalid replacements leave the previous composition unchanged. A product that is a component of a bundle must stay a one-time product: `PATCH` that turns it into a subscription (`product_type`) or a bundle answers **400** `VALIDATION_ERROR` (`details.product_type: ["bundle_component"]`) and changes nothing; remove it from its bundles first. A `POST` whose `bundleItemIds` are refused (unknown or repeated id, another bundle, a subscription, an archived product) returns **400** `VALIDATION_ERROR` and creates nothing, so the corrected request can reuse the same slug. If a containing bundle is archived, restore that bundle before editing its contents. Changing `bundleItemIds` of an archived bundle returns **409** `CONFLICT` with `error.details.code: ["bundle_archived"]` and saves nothing (activating an archived product: `["product_archived"]`); sending its saved list unchanged is accepted.

Changing `is_bundle` of an archived product returns **409** `CONFLICT` with `error.details.code: ["bundle_archived"]`; restore the product first. Refused `categories`, `tags` or `bundleItemIds` values are reported under their own field in `error.details` (for example `error.details.bundleItemIds`). A category or tag id that does not exist returns **400** `VALIDATION_ERROR` with `error.details.categories` or `error.details.tags` listing it (`"Unknown tag: <id>"`) and saves nothing; before 2026.12.2 `PATCH` answered **207** with a general `_warnings` entry and `POST` created the product without that link. A slug that is already taken returns **409** `ALREADY_EXISTS` with `error.details.slug: ["taken"]`; removing event sessions that already have reservations returns **409** with `error.details.code: ["sessions_reserved"]`. `GET /products/{id}` includes `sale_quantity_sold`, the number of units sold at the sale price; it is read-only in the API. In the product editor, **Reset counter** sets it back to 0 after a confirmation, so the sale limit starts again; the editor confirms the reset next to the counter and records it in the audit log. `GET /products/{id}/oto` answers **500** `INTERNAL_ERROR` when the offer cannot be read, never `has_oto: false`, so a client does not mistake a failed read for "no offer". `GET /payments` answers **400** `INVALID_INPUT` with `error.details.date_from` or `error.details.date_to` set to `["invalid"]` when that filter is not an ISO 8601 date (`2026-12-01`) or date-time with `Z` or an offset (`2026-12-01T10:00:00Z`), instead of ignoring or guessing it. `POST /payments/export` accepts the same formats and answers **400** `INVALID_INPUT` to any other value, with the same `error.details.date_from` or `error.details.date_to` (any other refused filter is named in `error.details` the same way). In both, a date without a time is a whole UTC day: `date_from=2026-12-01` starts at 00:00 UTC and `date_to=2026-12-01` includes the whole of that day (before 2026.12.2 it ended at 00:00 and left the day out); a date-time is used as given, inclusive.

An existing active bundle containing an already archived component can still be purchased and grants access to that component. Its checkout shows every component, including archived ones; archiving a standalone offer does not remove bundle entitlements.

- `DELETE /products/{id}` on a product **without** orders, licenses, buyer access or subscriptions deletes it: **204**.
- The same call on a product **with** such history moves it to the **archive** instead: **200** with
  `{ "data": { "id": "…", "status": "archived", "impact": { "orders": 3, "invoices": 1, "licenses": 2, "accesses": 3, "subscriptions": 0, "hasHistory": true } } }`.
  An archived product has `archived_at` set and `is_active: false`: it is no longer sold and leaves the store, public
  endpoints, product lists and pickers (also with the waitlist on), and every record stays. Buyers who have access keep
  the content and still see it under My products. Repeating the call returns the same 200.
- `GET /products?status=archived` lists archived products. The other `status` values (`all`, `active`, `inactive`) never include them.
- `POST /products/{id}/restore` moves it back to the product list as inactive; activate it with `PATCH {"is_active": true}`.
- `PATCH` with a `status` field returns **400** `INVALID_INPUT` naming these two operations; archiving goes through `DELETE`.
  Activating an archived product returns **409**.
- `DELETE /products/{id}?permanent=true` deletes an archived product: **204**. Orders, invoices, licenses, ended
  subscriptions and reservations for past sessions stay with `product_id: null` and the product name from the time of
  purchase (`product_name`); buyers lose access; partner commission rules are removed.
  A product with history that is not archived returns **409** (archive it first). It also returns **409** and stays in
  the archive while it has an **active subscription** (Stripe status `trialing`, `active`, `past_due` or `incomplete`),
  a **reservation for an upcoming session** (confirmed or still held, session not yet ended) or recorded partner commissions.
- `GET /products/{id}/deletion-impact` returns the `impact` object above without changing anything, plus
  `activeSubscriptions`, `futureReservations`, `affiliateRules`, `affiliateCommissions`, `bundles` (count) and
  `bundleReferences` (array of `{ "id": "…", "name": "…", "archived": false }` identifying every containing bundle, including inactive or archived bundles; `archived: true` marks a bundle that blocks only permanent deletion).
  `orders` counts placed orders only. Opened and abandoned checkouts are not in the number, but the product still has history and is archived instead of deleted.
- Licenses (`GET /licenses`, `/licenses/{id}`) and payments of a permanently deleted product return `product.name`
  from the time of purchase.

Webhooks: archive and restore send `product.updated` (`changedFields` contains `archivedAt`; archiving an active product also
sends `product.unpublished`). A permanent delete sends exactly one `product.deleted`.

### Co-creator share

A co-creator is one person who earns a fixed share of every purchase of a **one-time** product, with or without a
coupon (for example an author sharing revenue with the shop). The share is **added** to the partner commission on the
same purchase, also when the partner and the co-creator are the same person (20% + 10% = 30%).

```http
PUT /api/v1/products/{id}/cocreator
{ "email": "author@example.com", "rule": { "percentage_bps": 1000 }, "expected_revision": 0 }
```

- `rule` is either `{ "percentage_bps": 1..10000 }` (percent of the line's net amount) or
  `{ "fixed_minor": "1500", "currency": "PLN" }` (minor units, capped at the line's net amount).
- Optional `display_name` (1–120 characters) names the person. Without it a new co-creator is named after the part of
  the e-mail before `@`. Sending a different `display_name` for a person who already has a name renames them
  (since 2026.12.2; earlier it was ignored); the old and new name are written to the audit log in the same transaction.
  Without `display_name` the saved name stays.
- The person needs an account: they sign in once with that e-mail. Unknown e-mail: **404**. Subscriptions and missing
  partner program settings (hold days, payout thresholds): **400**. Stale `expected_revision`: **409** (omit it to overwrite).
- Only purchases whose checkout started after the change earn the new share; earlier purchases keep what they had.
  `DELETE` stops it for future purchases (**204**); earned shares stay and follow refunds and disputes.
- `GET` returns `revision`, `program_configured` and `cocreator` (`display_name`, `email`, the share, `since`,
  `terms_accepted`). Co-creator shares are paid out only after the person accepts the **creator terms**
  (Dashboard → Affiliate program → Creator terms; the person accepts them on their earnings page).
- `commission.accrued` / `commission.reversed` webhooks carry `commission.kind` (`referral` or `cocreator`).
- Partner and co-creator commissions after a **partial refund** follow the money kept (since 2026.12.6). A later refund
  also takes back a manual correction that would leave more than that commission; a correction made after the refund stays.

### Users & Access

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/users` | `users:read` | List users |
| GET | `/users/{id}` | `users:read` | Get user |
| GET | `/users/{id}/access` | `users:read` | List user's product access |
| POST | `/users/{id}/access` | `users:write` | Grant product access |
| GET | `/users/{id}/access/{accessId}` | `users:read` | Get access record |
| PATCH | `/users/{id}/access/{accessId}` | `users:write` | Extend/modify access |
| DELETE | `/users/{id}/access/{accessId}` | `users:write` | Revoke access |

### License on access grants

`GET /users` sorts by `created_at` (default), `email`, `last_sign_in_at`, `total_products`, `total_value` or `last_access_granted_at`. Every user in the response has `email` and `last_sign_in_at`, whatever the sort (since 2026.12.7; before, sorting by one of these two left it out).

`POST /users/{id}/access` accepts `issue_license` (default `true`) and optional `license: { domain, customFieldValues, locale }`. For products configured to issue licenses, it uses the product tier and duration; a grant with an end date (`access_duration_days` or `access_expires_at`) caps the license at that date, so the key never outlives the access. Sellf emails the key and returns `license: { id, status, email_sent, email_pending, email_retry_at, email_pending_reason }`. `email_pending: true` means the grant and the key are saved and the email is queued; Sellf sends it automatically at `email_retry_at`. `email_pending_reason` is `address_limit` when the address already received its daily maximum of sign-in emails from the shop (the email waits until that limit resets), or `delivery_retry` when the mail service refused it for now. Set `issue_license: false` for access alone. A bundle issues only its own license, without component licenses. Granting a bundle also grants each of its components; the panel's **Grant access** does the same (since 2026.12.4; before, only the bundle itself was granted). With no term on the bundle access each component gets its own access period, as on a purchase. With a term, a component ends with the bundle, or earlier when its own period is shorter; access the buyer already has to a component is never shortened. Revoking the bundle access takes away what this grant gave: a component the buyer also has from another source (an order, a subscription, another bundle, a separate grant or a free claim made before the bundle was granted) stays with that term. While the bundle gives the component, the shop treats it as a product the buyer already has: claiming it for free or with a coupon adds nothing, the coupon stays unused, and revoking the bundle still takes the component away. To let the buyer keep it, grant the component separately. A free claim made during the bundle, in the shop or by a direct call of the database function `grant_free_product_access` with the buyer's session, is recorded as a source of its own. This holds only while the component is open to free claims now (a one-time product inside its availability window) and only without a coupon; a claim outside the window, of a component that is not a one-time product, or with a coupon adds nothing (the coupon stays unused). When the buyer's subscription to a component ends before the bundle term, the buyer keeps the component until the bundle ends. A component sold as a subscription can never be claimed for free (free claims exist only for one-time products), so the buyer keeps it through the bundle or through their own subscription. Changing the end of the bundle access moves those components the same way. A refund never shortens access granted by hand. The components are those the bundle had at the time of the grant. The `201` response lists components that could not be granted in `failed_components` (`[{ "product_id", "name" }]`, empty when all were): grant those by hand. If a component could not be granted when a buyer claimed a free bundle, Sellf records the failure in the admin action log (`bundle_component_grant_failure`); grant that component by hand. Claiming a free bundle again, in the shop or by a direct call of `grant_free_product_access`, adds the components that are missing, up to 20 times an hour (above that it is refused). It does so only while the bundle itself is open to free claims (a one-time product inside its availability window and still free); outside the window, with a partial coupon or after the bundle became paid, a repeated claim adds nothing. Repeating the grant for a product the user already has only retries a pending license, with one exception: when the grant's license was revoked by hand, the repeated grant sets the requested access end and issues a new license (a new `license.order`, so the revoked key stays on the revocation list). `PATCH /users/{id}/access/{accessId}` takes `extend_days` (days added to the current end, or to now when access has already ended; 1–3650), `access_expires_at`, or `access_duration_days` (a term counted from now, 1–3650); an end date more than ten years ahead answers `400` (the same limit as granting access), and after adding days or setting `access_expires_at` the returned `duration_days` is the whole days from the last grant or renewal to the new end, or `null` when that exceeds 3650 days (since 2026.12.2; before, it kept the earlier value). Granting access with an end date records `duration_days` the same way. Changing the end of such a grant with `PATCH /users/{id}/access/{accessId}` keeps its license ending with the access: a later end re-signs the license and emits `license.updated` with the new `licenseKey`; an earlier end revokes the old license (its key goes on the revocation list) and issues a new one with the shorter expiry (`license.revoked` + `license.issued` with the new `licenseKey`), and the buyer receives the new key by email. When the license has to be signed and the seller has no active signing key, the request answers `409` with `error.code: "LICENSE_SIGNING_KEY_MISSING"` and the access stays unchanged. When two changes of the same access end arrive at the same moment, both are answered within a few seconds: one is saved, and the other is applied to the saved state or answered with `409` and `error.code: "CONFLICT"` (read the access again and repeat). A repeated grant after a license revoked by hand (`POST /users/{id}/access`) changes the access end the same way and can answer the same two `409` codes, `LICENSE_SIGNING_KEY_MISSING` and `CONFLICT`, with nothing changed. When its new license cannot be issued (for example, no active signing key), it answers `409` `LICENSE_ISSUANCE_FAILED` with the saved `access`; repeat the grant once the cause is fixed.

Issuing or revoking a key additionally requires `licenses:write`. Without that scope only access changes, and `license_warning` explains the skipped license operation. This includes `PATCH /users/{id}/access/{accessId}` (from 2026.12.6): a key without `licenses:write` moves the access end and leaves the license as it is, and when a key with that scope would have changed the license, the `200` response carries `license_warning`. The product's license validity still caps the license, so moving an access end beyond it changes nothing and carries no warning. Such a change needs no active signing key. Issuance failure, or an email that could not be sent nor queued, returns `LICENSE_ISSUANCE_FAILED` with the saved access; repeating POST continues the same grant and key.

`DELETE /users/{id}/access?product_id={uuid}` and `DELETE /users/{id}/access/{accessId}` accept `revoke_license=true|false` (default `true`). Only the license from that grant is revoked, or the one issued for a free claim of that product (from 2026.12.6); purchased keys remain. Set `false` to keep the key. Normal success returns 204; a skipped revocation due to scope returns 200 with `license_warning`.


### Coupons

When creating or editing a coupon, Sellf trims each address in `allowed_emails`, converts it to lowercase and removes duplicates. A coupon for `Jan@Example.com` also works for `jan@example.com`.

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/coupons` | `coupons:read` | List coupons |
| POST | `/coupons` | `coupons:write` | Create coupon |
| GET | `/coupons/{id}` | `coupons:read` | Get coupon |
| PATCH | `/coupons/{id}` | `coupons:write` | Update coupon |
| DELETE | `/coupons/{id}` | `coupons:write` | Delete coupon |
| GET | `/coupons/{id}/stats` | `coupons:read` | Get usage statistics |

If a coupon is linked to an order (even an unpaid one) or a partner, deactivate it instead of deleting it.
`DELETE /coupons/{id}` → `409 CONFLICT`, `error.details.reason` contains `order_linked` or `affiliate_bound`.

`discount_type` accepts `percentage`, `fixed` and `set_price`.
For `set_price`, `discount_value` is the final unit price of the main product in
`currency` (required, must match the product). For example, `30` PLN charges 30 PLN
at either the 47 or 67 PLN event tier. Quantity multiplies this price; bumps keep
their price regardless of `exclude_order_bumps`. A higher set price never raises
the current price. Zero uses the existing free-access flow; embed directs buyers
to the standard checkout for free access. JPY requires integers. Coupons do not
change Omnibus lowest-price history. This type is available to all sellers.

`GET /coupons` leaves out one-time-offer coupons that expired unused more than an hour ago. Sellf keeps
some of them, switched off, as the record that the offer was already made.

`GET /coupons/{id}/stats` counts the discount each order actually received: the list total of its
saved order lines minus their discounted total (bumps included). Orders completed before Sellf saved
the discounted line totals hold only the price paid, so their redemptions report `discount_amount: 0`.
Amounts are added up per order currency, because a coupon without a currency is used in several:
`summary.total_discount_by_currency`, `daily_usage[].amount_by_currency` and `usage_by_product[].amount_by_currency`
list `{ currency, amount }`, and each of `recent_redemptions` carries its `currency`. `total_discount_amount` and
`amount` hold the same sum only when all orders share one currency; with several currencies they are `null`.

A refund (full or partial, in Stripe or by bank transfer) and a lost dispute do **not** give a coupon use back:
`current_usage_count` and the order's redemption stay, so `usage_limit_global` and `usage_limit_per_user` count the
refunded order as a use. Only cancelling or releasing an unpaid order (for example a bank transfer that never
arrived), or the end of its payment term, frees its use. To let a buyer use the coupon again, raise the limit with `PATCH /coupons/{id}`.

### Payments

Both `GET /api/v1/payments` and `GET /api/v1/payments/{id}` return the mode saved on the order.
**Issue your own invoice only when `document_issuer` is `shop`** (in webhooks, `documentIssuer` is `shop`).

A converted order (the buyer paid in another currency than the product's) also has `base_amount` (value in the product currency, minor units, at the order's rate, before refunds), `base_currency`, `exchange_rate`, `exchange_rate_mid`, `exchange_margin_bps`, `exchange_rate_source` and `exchange_rate_at`; otherwise they are `null`. `amount` and `currency` stay what was charged. The revenue analytics endpoints count converted orders in the product currency.

| `sales_mode` | `document_issuer` | `tax_liability` | `presentment_amount`, `presentment_currency` |
| --- | --- | --- | --- |
| `direct` (including older orders) | `shop` | `null` | both `null` |
| `managed` (Managed Payments) | `link` | `stripe`, `shop` or `review` after settlement | buyer amount and currency, or both `null` |

In `managed` mode Link issues the document even when the shop handles tax.
`amount` and `currency` still describe the order, for example `50000` and `PLN` when the buyer paid
`9836` in `GBP`. Both amounts use the minor units of their respective currencies.

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/payments` | `payments:read` | List payments (`?embed=attribution` adds the frozen purchase source) |
| GET | `/payments/{id}` | `payments:read` | Get payment details |
| PATCH | `/payments/{id}` | `payments:write` | Update payment metadata |
| GET | `/payments/stats` | `analytics:read` | Payment statistics (aggregates only) |
| GET | `/analytics/attribution` | `analytics:read` | Where purchases came from — aggregates by channel / UTM, net of refunds, major units ([Purchase sources](/purchase-attribution/)) |
| POST | `/payments/export` | `payments:read` | Export payments (CSV) |
| POST | `/payments/{id}/refund` | `payments:refund` | Refund a payment, including partial refunds (`amount`, `reason`); optional `Idempotency-Key` header; a bank transfer order needs `bank_transfer_sent: true` (see below) |
| POST | `/payments/{id}/mark-paid` | `payments:write` | Book a bank transfer (`amount` minor units, `paidAt`); for a cancelled order add `acceptCancelled: true` and `reason`, and `acceptOversold: true` when the preview says `oversold`, otherwise 409 `CONFLICT` with `error.details.code: ["oversold_confirmation_required"]` ([Bank transfers](/bank-transfers/)) |
| POST | `/payments/{id}/cancel` | `payments:write` | Cancel an unpaid bank transfer order (`reason`) |
| POST | `/payments/{id}/invoice` | `payments:write` | Issue through the shop’s provider without a request body. Returns `number` and `view_url` for the same invoice on repeat calls. Retry later on 409 `CONFLICT` (issuance in progress). Configure the provider on 503 `SERVICE_UNAVAILABLE`. |
| POST | `/payments/{id}/invoice-issued` | `payments:write` | Mark an invoice issued outside Sellf (the order no longer expires) |
| GET | `/payments/{id}/late-transfer-preview` | `payments:read` | Facts before accepting a transfer that arrived after cancellation: price then and today, seats in the session and price tier, `oversold`, coupon state ([Bank transfers](/bank-transfers/)) |

Payment lists and details include `is_test_payment`. By default, `GET /payments/stats` excludes known Stripe test payments. To include them, call `GET /payments/stats?includeTest=1` with `analytics:read`.

`PATCH /payments/{id}` merges your `metadata` into the order. Names the shop uses are refused with **400** and listed in the message: `locale`, `email`, `user_id`, `product_id`, `base_unit_price`, `base_bump_prices`, `fx_rounding`, `delivery_consent`, coupon, bump, invoice-address, dispute and event fields, and every name starting with `_`, `sf_` or `sellf_`. The merged metadata holds at most 32 KB (an order already larger takes a change that does not grow it). The audit log records the key and the changed names, not the values.

`GET /payments` and `GET /payments/{id}` also return `subscription_id` (the id of the Sellf subscription the order belongs to, otherwise `null`), `cancel_note` (the reason the administrator gave when cancelling a bank transfer order, otherwise `null`) and `provider_payment_ref` (the payment's number at its payment operator, for example the Tpay transaction id of an order brought over from a previous shop, otherwise `null`; also shown in the order details in the panel). An order brought over by a [history import](/import-history/) also
has `source_system`, `source_ref` and `source_gateway` (the previous shop, the order's number there and the gateway
that took the payment, e.g. `woocommerce`, `4512`, `przelewy24`); they are `null` for orders placed in Sellf.
The `search` parameter of `GET /payments` also finds an imported order by its number in the previous shop, typed with
or without `#` (an exact match, any letter case).

### History import

Moves orders, customers and access from another shop into Sellf; the whole procedure is in
[Importing sales history](/import-history/). All amounts are minor units.

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| POST | `/imports` | `imports:write` | Open a batch (`source_system`, optional `label`) |
| POST | `/imports/{id}/items` | `imports:write` | Import up to 100 `customer`, `order` or `access` items; `?dry_run=true` checks everything and keeps nothing |
| GET | `/imports` | `imports:read` | List batches, newest first |
| GET | `/imports/{id}` | `imports:read` | Batch report: outcomes per kind, totals per currency, date range, `revert_blockers`; for a reverted batch the report it had when reverted, with `removed` |
| GET | `/imports/{id}/items` | `imports:read` | Item results (`?outcome=`, `?kind=`) |
| POST | `/imports/{id}/complete` | `imports:write` | Close the batch and send one `import.completed` webhook |
| POST | `/imports/{id}/revert` | `imports:write` | Remove everything the batch created, or `409` with `details.blockers` |

### Order Bumps

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/order-bumps` | `products:read` | List order bumps |
| POST | `/order-bumps` | `products:write` | Create order bump |
| GET | `/order-bumps/{id}` | `products:read` | Get order bump |
| PATCH | `/order-bumps/{id}` | `products:write` | Update order bump |
| DELETE | `/order-bumps/{id}` | `products:write` | Delete order bump |

### Webhooks

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/webhooks` | `webhooks:read` | List webhooks (signing secret masked: `whsec_…a1b2`) |
| POST | `/webhooks` | `webhooks:write` | Create webhook (returns the full signing secret once) |
| GET | `/webhooks/{id}` | `webhooks:read` | Get webhook (signing secret masked) |
| PATCH | `/webhooks/{id}` | `webhooks:write` | Update webhook |
| DELETE | `/webhooks/{id}` | `webhooks:write` | Delete webhook |
| POST | `/webhooks/{id}/rotate-secret` | `webhooks:write` | Rotate the signing secret (returns the new full secret once; see [Webhooks](/webhooks/#signing-secret)) |
| POST | `/webhooks/{id}/test` | `webhooks:write` | Send test event |
| GET | `/webhooks/logs` | `webhooks:read` | List delivery logs |
| POST | `/webhooks/logs/{logId}/retry` | panel session | Retry failed delivery |
| POST | `/webhooks/logs/{logId}/archive` | `webhooks:write` | Archive a failed delivery (any other status: 409) |
| GET | `/webhooks/events?status=abandoned` | `webhooks:read` | Business events abandoned before delivery (no payload) |
| POST | `/webhooks/events/{id}/retry` | panel session | Re-queue an abandoned business event |

### Integrations

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/integrations` | `integrations:read` | Read tracking and consent integrations (no secrets) |
| PATCH | `/integrations` | `integrations:write` | Update tracking and consent integrations |

Supported fields: `gtm_container_id`, `gtm_server_container_url`, `gtm_ss_enabled`, `ga4_measurement_id`, `google_ads_conversion_id`, `google_ads_conversion_label`, `facebook_pixel_id`, `facebook_capi_token`, `facebook_test_event_code`, `fb_capi_enabled`, `conversion_tracking_mode`, `umami_website_id`, `umami_script_url`, `cookie_consent_enabled`, `consent_logging_enabled`, `consent_provider`, `external_consent`.

`facebook_capi_token` is write-only: it is stored encrypted and never returned (`GET` answers `facebook_capi_token_set`). Omit the field to keep the stored token; send `null` to remove it.

`consent_provider` is `sellf` (the built-in banner) or `external` (the banner from your site). `external_consent` holds its settings: `adapter` (`auto` or a system name), `snippet` (the banner code pasted as a string, saved as a list of scripts, or that list as read), and optional `mapping`, `origins` (extra `https://` origins your banner needs; together with TrackStack `sgtmOrigins` and `umami.src` at most 10) and `trackstack`. Unknown fields are rejected. Switching to `external` or changing its settings needs Pro (403); going back to `sellf` is always allowed, and a running external banner keeps working without Pro. The `PATCH` answer lists `changed_fields` and `detected_consent_adapter`.

Supported outgoing event types include purchases, leads, waitlist signups, `refund.issued`, `refund.updated`, `dispute.created`, `dispute.closed`, `license.issued`, `license.revoked`, `license.restored`, `license.expired`, `license.updated`, `license.reissued` (all Pro), subscription lifecycle events, and invoice payment events.

### Analytics

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/analytics/dashboard` | `analytics:read` | Dashboard overview |
| GET | `/analytics/revenue` | `analytics:read` | Revenue breakdown |
| GET | `/analytics/top-products` | `analytics:read` | Top performing products |

### Refund Requests

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/refund-requests` | `refund-requests:read` | List refund requests |
| GET | `/refund-requests/{id}` | `refund-requests:read` | Get request details |
| PATCH | `/refund-requests/{id}` | `refund-requests:write` | Process (approve/deny) |

Buyers can file a refund request only for a paid order (`completed` or `partially_refunded`); an order awaiting
a bank transfer, cancelled or disputed offers no request. Approving a request whose payment is not refundable
returns `409 CONFLICT` with `details.reason = ["payment_not_refundable"]` and leaves it `pending`; reject it instead.
Each order has one request: a pending, rejected or approved request blocks a new one; only a cancelled request can be filed again.
Approving a request for an order paid by bank transfer requires `bank_transfer_sent: true` (the money was sent back
from your bank). The approved amount follows one rule for Stripe and bank transfers: the `amount` you send (minor
units; it may exceed the request), otherwise the `requested_amount`, at most what is still refundable; a request for
the whole order refunds the rest. An `amount` above what is still refundable returns `400` with
`details.reason = ["amount_exceeds_refundable"]`; read the request again and decide on the current amount.
Each item of `GET /refund-requests` carries what the decision needs: `refund_method` (`stripe`, `bank_transfer`, or `external` for an order paid outside Sellf, e.g. imported),
`refundable_amount` (minor units still refundable on the order), `approval_amount` (what an approval without
`amount` refunds), `failed_refund_id` (set when the order's last refund failed or was canceled in Stripe) and `payment_status`
(the order's current status). Approving a request whose order changed in the meantime (refunded, disputed) returns `409`
with `details.reason = ["payment_not_refundable"]`; the panel then re-reads the list and names the order's current status.
A refund recorded or a decision made between reading and approving returns `409` with `amount_exceeds_refundable`
(less is left to refund; the panel shows the new amount) or `request_not_open` (the request was already decided; the
panel names its status). A decision the current status no longer allows (approving an `approved` or `cancelled` request, rejecting one that is not `pending`) returns `400` with `request_not_open`; an `expected_status` that differs from the current status returns `409` with `request_not_open`. While the Stripe
refund of the same approval is still in progress, the answer is `409` with `request_in_progress` and the request stays
`approved` (since 2026.12.2; it used to return `500` and reopen the request). When Stripe did not receive the refund, the
request returns to `pending` and you can approve it again. When Stripe does not confirm it (e.g. a broken connection), the
answer is `500` with `refund_outcome_unknown` and the request stays `approved`: check the payment before refunding again. Send `expected_status` with the status you last read
(e.g. `"pending"`): when another admin decided the request in the meantime, the answer is `409` with `request_not_open`
and nothing changes. The panel always sends it, so a window left open cannot approve a request someone else rejected.
When a Stripe refund
of an approved request fails later, the request returns to `pending` (a `refund.requested` event with
`statusBefore: "approved"`) so it can be decided again.

**Refund request body.** Without a body (empty), `POST /payments/{id}/refund` refunds the whole remaining amount.
A body you send must be a JSON object, e.g. `{"amount": 1000}`. Any other body (a bare number such as `1000`, an
array, a string, `null`, or JSON with a syntax error such as a trailing comma) returns `400 INVALID_INPUT` and
refunds nothing; before 2026.12.1 such a body refunded the whole payment. `refund.currency` in the response is the
ISO 4217 code in upper case (`PLN`) for Stripe and bank transfer refunds alike, as in webhooks.
A payment that is already refunded in full answers `400 INVALID_INPUT` with `details.reason = ["already_refunded"]`
and refunds nothing, also when it was refunded directly in Stripe (for example in the Stripe Dashboard) before Sellf
recorded it; before 2026.12.2 that case answered as a failed refund. Sellf records the Stripe refund when its `charge.refunded` webhook arrives.

**Bundles and group orders after a refund** (since 2026.12.6). A full refund recomputes a bundle before its components,
so a period you gave by hand stays for both. Participants of a group order lose the products the order gave them, also
components you have since removed from the bundle; what they bought themselves stays. If a full refund later fails or is
canceled while the order has a dispute you have not won (open or lost), the order returns to `disputed`.

**Disputes, sign-ins and simultaneous decisions** (since 2026.12.6). A partial, failed or canceled refund recorded on a
disputed order keeps the status `disputed` until Stripe decides the dispute; a refund of the whole amount makes it
`refunded`. A full refund ends the access of whoever holds the order at that moment, also a guest who is signing in
for the first time. A refund request gets one decision: a second approval or rejection sent at the same time answers
`409` `request_not_open`. A refund request keeps your whole `admin_response` (up to 2000 characters), which the buyer reads in **My purchases**;
the order keeps its first 1000.

**Payments waiting for your decision.** A refund of a payment that has no order is written to its entry, shown as the
returned amount. After any refund such a payment is never completed automatically: a full refund removes it from the
list, after a partial one it stays until you mark it decided. A refund or dispute of an online payment of a bank
transfer order that arrives before the payment is stored is answered with an error, so Stripe delivers it again.

**Repeated refund requests.** `POST /payments/{id}/refund` accepts an `Idempotency-Key` header (1–255 printable ASCII
characters). A key belongs to the API key that sends it: another API key with the same header makes its own refund.
A request repeated with the same key — for example after a client timeout — returns the refund made by
the first one with `idempotent_replay: true` instead of refunding again; the same key with a different `amount`
returns `409 CONFLICT` (`details.reason = ["idempotency_key_reused"]`). Without the header, the same request (same
`amount`, same API key) repeated within 10 minutes is treated the same way; a deliberate second refund of the
same amount within that window needs its own key. A refund that failed or was canceled in Stripe does not count.
Two such requests sent at the same moment also make one refund: the one that finishes second returns the same refund
with `idempotent_replay: true` (before 2026.12.2 it answered `409 CONFLICT`). A repeated answer gives the
`payment_status` and `total_refunded` that refund left, as the first answer did, also when the order changed since. Only if the first request is still
running in Stripe when the second gives up waiting does the second answer `409 CONFLICT` with
`details.reason = ["request_in_progress"]`; nothing is refunded by it, so repeat it with the same key to read the result.
A repeat of a full refund also finishes what an interrupted first request may have left undone: it ends the order's
access and its subscription again (both are no-ops when already done; access granted by hand after the refund stays).
For an order paid by bank transfer, send the money back from your bank, then call the endpoint with
`bank_transfer_sent: true` (without `amount`: the whole remaining amount; a repeat with the same key returns that
refund): Sellf records the refund (`refund.method: "bank_transfer"`), with the same access,
license and webhook effects as a Stripe refund. Without that flag the request returns `400` with
`details.reason = ["bank_transfer_not_confirmed"]`.
An order paid outside Sellf (a [history import](/import-history/)) is refunded the same way: return the money
outside Sellf, then call the endpoint with `bank_transfer_sent: true`; Sellf records the refund
(`refund.method: "external"`) and never sends money through Stripe. Without that flag the request returns `400` with
`details.reason = ["external_refund_not_confirmed"]`; approving a refund request for such an order
(`PATCH /refund-requests/{id}`) answers the same.

A refund does not give the order's coupon use back (`current_usage_count` stays; see [Coupons](#coupons)).

### Licenses (Pro)

The `tier` in license lists and details comes from the stored issued token. It keeps its issuance-time value after a product tier changes or the product is permanently deleted; a license without a tier returns `null`. Lists omit tokens. In license details, `token` is `null` unless the key has `users:read` or `payments:read`.

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/licenses` | `licenses:read` | List; filters `product_id`, `email`, `status` (`active`/`expired`/`revoked`), `source` (`purchase`/`manual`/`api`); no tokens |
| POST | `/licenses` | `licenses:write` | Issue `{ productId, email, domain?, customFieldValues?, sendEmail? = true, locale? }`; returns the license with `token`, `jwksUrl`, `crlUrl`, `emailSent`, `emailPending` |
| GET | `/licenses/{id}` | `licenses:read` | One license including its signed `token` (with [buyer data](#buyer-data) access) |
| DELETE | `/licenses/{id}` | `licenses:write` | Permanent revocation (same as the panel). A license key carries the order, not the single license, so this revokes **every license of the same order** (order bumps and components of a paid bundle too; in a free bundle claimed since 2026.12.7 each component is its own order). The response lists the ids it changed in `revokedLicenses`; each gets its own `license.revoked` event and audit entry |

Issuance and revocation send `license.issued` / `license.revoked`. The product must have
license issuance enabled and the seller an active signing key, otherwise `409 CONFLICT`.
`domain` works only when the product has the **License domain** field; without that field Sellf
ignores it and the license carries no domain.
Unless `sendEmail: false`, the buyer gets the key by email. `emailPending: true` means the license
is issued but the mail provider refused the email for now (for example Supabase Auth's
per-recipient limit); Sellf retries it automatically, so do not issue the license again.

**CLI.** `admin-panel/scripts/issue-license.ts` issues through this endpoint
(`SELLF_URL`, `SELLF_API_KEY`); `--offline` signs locally with the seller's private key
using the same token format, but such a license is not recorded: it cannot be revoked in
Sellf and sends no webhook or mail. Sellf's own Pro licenses are issued the same way by
the TSA instance, so there is no separate generator.

### Variant Groups

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/variant-groups` | `products:read` | List variant groups |
| POST | `/variant-groups` | `products:write` | Create variant group |
| GET | `/variant-groups/{id}` | `products:read` | Get variant group |
| PATCH | `/variant-groups/{id}` | `products:write` | Update variant group |
| DELETE | `/variant-groups/{id}` | `products:write` | Delete variant group |

### System

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/system/status` | `system:read` | System status and version |
| GET | `/system/update-check` | `system:read` | Check for updates |
| POST | `/system/upgrade` | `system:write` | Trigger self-upgrade |
| GET | `/system/upgrade-status` | `system:read` | Poll upgrade progress |
| GET | `/system/maintenance` | `system:read` | Maintenance mode: state, source (`file`, `env`, `database`), server file path |
| PATCH | `/system/maintenance` | `system:write` | Switch maintenance mode (database source): `{ "enabled": true, "message"?, "expected_end_at"? }` |

While maintenance mode is on, the checkout routes answer `503` with `code: "MAINTENANCE"` and
`Retry-After`; API v1 and Stripe webhooks keep working. See [Maintenance mode](/maintenance/).

### Checkout settings

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/settings/checkout` | `system:read` | Read checkout settings: `{ "invoice_recipient_enabled": false }` |
| PATCH | `/settings/checkout` | `system:write` | Change them; body exactly `{ "invoice_recipient_enabled": true }` (other fields → `400`) |

`invoice_recipient_enabled` (default `false`) lets buyers in the standard checkout add a different
invoice recipient (an institution, always with a Polish NIP). The recipient is stored with the order
and sent as `invoice.recipient` in `purchase.completed`. Subscriptions do not take a separate recipient.
Every change is written to the audit log with the admin's user ID (for an API key: its owner). The
setting and its audit entry are saved in one database transaction: when the entry cannot be written,
nothing is saved, the setting keeps its previous value and the API answers `500`. Other checkout and
shop settings are never touched by this call.

### API Keys (session auth only)

These endpoints require admin session authentication — API keys cannot manage other keys.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api-keys` | List your API keys |
| POST | `/api-keys` | Create new key (returns secret once) |
| GET | `/api-keys/{id}` | Get key details |
| PATCH | `/api-keys/{id}` | Update key (name, scopes, rate limit) |
| DELETE | `/api-keys/{id}` | Revoke key |
| POST | `/api-keys/{id}/rotate` | Rotate with grace period |

---

## Public, Session, And Stripe-Signed Routes

These routes are intentionally not part of API-key authenticated `/api/v1`.

### Embedded Checkout

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/embed/checkout-session` | Public origin validation | Create an embedded checkout session for an allowed origin |
| POST | `/api/embed/free-access` | Public origin validation | Grant access for free embedded products |
| GET | `/embed/v1/checkout.js` | Public script | Self-hosted checkout embed script for external pages |

Paid embeds show a coupon field above the checkout. Buyers can type a code and press Apply; the discount is validated on the server with the same rules and limits as the storefront checkout (per-code attempt throttle, captcha as for any paid embed). A rejected code shows an error under the field and leaves the current checkout payable.

To prefill a code, for example from a seller or affiliate link, add `data-coupon` to the embed element. The buyer can still change it:

```html
<div data-sellf-embed data-product-slug="my-course" data-coupon="SPRING25"></div>
<script src="https://YOUR_SELLF/embed/v1/checkout.js"></script>
```

`POST /api/embed/checkout-session` accepts an optional `couponCode` (letters, digits, `_`, `.`, `-`; up to 64 characters). An invalid or unusable code returns `400` with an `error` message; no session is created.

Embedded checkout and CAPTCHA each have a separate limit of 120 requests per minute. On HTTP 429 wait 60 seconds before retrying.

The embedded checkout shows the price in the product's currency; Stripe does not convert it to the buyer's currency (Sellf turns Stripe Adaptive Pricing off in embedded and Stripe-hosted Checkout sessions, including **Pay online** for an order). [Managed Payments](/payment-mode/) sessions are the exception: Stripe does not accept this setting there.

### Customer Subscriptions

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/subscriptions` | Session | List the current customer's subscriptions |
| POST | `/api/subscriptions/{id}/cancel` | Session | Cancel at period end |
| POST | `/api/subscriptions/{id}/resume` | Session | Resume before the current period ends |

Resume works only for a cancellation the buyer scheduled (`cancel_scheduled_by_buyer` in the list); an end
scheduled by the seller answers **409**. A guest's subscription appears in the list after its first payment or trial.

### Subscription terms

- **One trial per product and buyer** (same account, e-mail or Stripe customer). A returning buyer pays at once and
  the checkout shows the amount due today. The checkout reply carries `trialDays` (`null` = no trial). An attempt
  abandoned before payment does not count. Deleted accounts are not remembered.
- **Price shown is the price paid:** a checkout opened before a price change still completes on the old price.
- **Pay what you want:** the amount reaches both your minimum and the smallest Stripe payment; there is no trial.
- **`payment_grace_days`** (0–90, default 14, per product, existing products included): days of access after the last
  paid period while a renewal is `past_due` or `paused`. `0` ends access when the payment fails. A successful payment
  restores it. Access from another source stays.

### Stripe Webhook

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/webhooks/stripe` | Stripe signature | Process checkout, refund, dispute, subscription, upcoming renewal, and invoice events |

Subscribe the Stripe endpoint to the events listed by `STRIPE_WEBHOOK_EVENTS` in `admin-panel/src/lib/constants.ts`.

### Waitlist

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/waitlist/signup` | Public or session | Capture waitlist signups and dispatch `waitlist.signup` outgoing webhooks |

The body is `application/json` (other media types get 415). A signed-in request without `email` uses the account
address and is accepted only from the shop's own pages (403 otherwise). One address is accepted 5 times a day from one
network and 20 times a day in total (429 after that).


## PlayerStack leads

[Email-confirmed lead forms and marketing consent](/playerstack-leads/).

### Dictionary and analytics validation

In the admin category and tag forms, invalid slugs and overlong names or descriptions show a localized error beside the field and focus the first invalid field. Correct the value and save again; refused edits leave stored data unchanged. API validation remains in place.

`GET /api/v1/analytics/dashboard` and `/api/v1/analytics/revenue` accept an optional UUID `product_id`; an absent or empty filter means all products. Invalid UUIDs return HTTP 400 with `error.code: INVALID_INPUT` before report data is read. Revenue also rejects invalid `period` or `group_by` values, unparseable dates and a start date after the end date. Valid filters and existing authentication/scopes are unchanged.

One revenue report has at most **3660 entries** (days, weeks or months by `group_by`, ten years by day). A longer range returns HTTP 400 `INVALID_INPUT`: choose a shorter period or `group_by=week|month`.

Key names are required and accept up to 100 characters. Form labels identify their controls; name errors appear beside the field in the panel language. Editing changes the name. Create a new key to change permissions or the rate limit.

An open key form keeps your draft while the panel refreshes. Opening another key clears the previous field error.

## Template and offer history

The history of the storefront template and of each product offer keeps the latest 50 saved drafts and resets. Older ones are removed when you save. Published versions, rollbacks and every revision you restored from stay, so you can return to any version that was public.
