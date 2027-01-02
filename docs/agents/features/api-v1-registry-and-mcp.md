# API v1 operation registry (OpenAPI)

The `[...path]` fallback returns JSON 404 and handles CORS preflight. It has no registry entry.
Every other `/api/v1` route handler has one entry in `admin-panel/src/lib/api/openapi/operations.ts`
(`operationId`, group, `x-required-scope`, summary, query, body, response). Bodies, queries and
responses reference the route's own zod validators — never a hand-written copy; routes that still
validate by hand carry a short `bodyHint`. `src/lib/api/openapi/spec.ts` turns the registry into
OpenAPI 3.1, served publicly at `GET /api/v1/openapi.json` (relative server URL, ETag, 5-min cache;
`If-None-Match` accepts `W/` values, lists and `*`).

**Adding or changing a v1 route = updating its registry entry.** `bun run test:api-contract`
(in PR CI and the release build) fails on a route without an entry or a stale entry (any HTTP
method and export form; only the standard CORS preflight OPTIONS — `handleCorsPreFlight` or an empty
204 with CORS-only headers — is skipped), on a scope or query
parameter that differs from what the route source checks/reads, on a flow the reader cannot follow
(computed scope list, searchParams passed on, non-literal name — declare `queryFromRoute` or make
it literal; a nested function with checks that is passed on instead of called), and on an invalid
OpenAPI document. Nested functions count only when the handler calls them by name or invokes them
in place. The reader works on the TypeScript AST
(`tests/unit/lib/api/route-inventory.ts`), so comments never count. Product responses are checked
against the spec with Ajv (`openapi-product-responses.test.ts`, SQL nulls; `ProductResponseDTO` is a
read schema mirroring `schema.snapshot.sql`, not the input validator); offers and the storefront
against a running app in `tests/api/openapi-responses.test.ts`. A validator you
want in the document must be exported from `src/lib/` (route files may only export handlers).

Product reads and writes share the payment mode and tax code validators in `ProductResponseDTO`,
`ProductCreateDTO` and `ProductUpdateDTO`. Missing `sales_mode` on creation uses the database default
`direct`. Product and order bump writes enforce the [payment mode rules](order-placement-and-checkout.md#tryb-płatności)
in PostgreSQL, including partial updates. Mixed-mode bumps return 400 with `bump_sales_mode_mismatch`.

The API part of both `llms.txt` files (`admin-panel/public/llms.txt`, `docs-site/public/llms.txt`) is
generated from the same document (`src/lib/api/openapi/llms.ts`: agent instructions from `info`,
group descriptions from `API_TAGS`, one line per operation) between `BEGIN/END GENERATED` markers;
the rest of each file is hand-written. `tests/unit/lib/api/llms-txt.test.ts` (in `test:api-contract`)
fails when a block is stale — run `bun run llms:update` in `admin-panel/`. Every MCP tool name written
in docs-site, `skills/`, `docs/`, README, FEATURES, BACKLOG or llms.txt must exist in the generated
list (`tests/unit/lib/mcp/tool-names-in-docs.test.ts`).

A route that checks two scopes declares `scope` and `extraScope` (`x-extra-scope` in the document; MCP
offers the tool only to a key with both).

`POST /api/mcp` reads its body with `readJsonBody` (1 MB) and refuses a batch of more than 20 messages before
the SDK transport sees it (`tests/unit/request-load/mcp-batch.test.ts`).

Tool arguments outside the input schema are refused before the API is called (`refuseUnknown`): a dropped
`amount` would turn a partial refund into a full one (`tests/unit/api/mcp-route.test.ts`).

## Course routes and the product version

`GET`/`PATCH /products/{id}/course` (`app/api/v1/products/[id]/course/route.ts`; shapes and save rules in
`lib/course/api.ts`, operations in `lib/course/apply.ts`). A write reads the product, applies the operations in
memory and saves once through `mutate_product_as` with `expected_updated_at`; PostgreSQL compares it under the row
lock. The version is the `updated_at` text as read: never convert it to a JS `Date` (microseconds).

- `lib/api/product-version.ts` maps the database refusals: `stale_product` → 409 with the current version,
  `version_required` (course content changed without a version) → 400.
- Operations refused on a product newer than `expected_updated_at` answer 409, not their field error.
- `PATCH /products/{id}` takes the same field (a write condition, not a column), checks the merged product
  (`courseSaveErrors`: layout removed by `flatten` or an explicit `sections: []` with the current version, never by a config without the key, content delivery only) and flattens `content_items`
  like the operations; `POST /products` flattens too. The panel editor sends the version it loaded.
- Tests: `tests/api/product-course.test.ts`, the refused panel save in `tests/admin-editor-feedback.spec.ts`.

## Product renewal settings

Product reads and writes include `renewal_enabled`, `renewal_price`, `renewal_duration_days` and `renewal_after_sale`.
Only the seller API and its generated MCP tools expose these settings. PATCH requires `expected_updated_at` for
any of the four fields. The product RPC checks the version under the same lock as a course edit. A base-only
edit also checks the [merged renewal settings](temporal-access.md#access-renewal-after-expiry).

## What a narrow key may see and change

- Buyer e-mails and order ids need `canReadBuyers(scopes)` (`users:read` or `payments:read`); otherwise the
  field stays as `null`: coupon stats, one-time-offer coupons (`lib/coupons/buyer-fields.ts`, also name search
  and name sort), import revert blockers (report and refused revert), co-creator e-mail, licenses
  (`licenseForCaller`, with the token) and refund requests (`refundRequestForCaller`). A new response with buyer data follows the same rule.
- A product redirect that forwards buyer data outside the shop needs it too (`lib/api/redirect-guard.ts`).
- Order notes go through `merge_order_metadata` (row lock, 32 KB, audit). A metadata key the shop starts to
  use is added to `lib/orders/reserved-metadata.ts`.

Both payment reads use the same open response schema for the order ID, amount, currency and
`paymentSalesFields` from `lib/payments/sales-fields.ts`. Preserve the other list and detail properties.
An invoice automation must check `document_issuer` for `shop`.

# MCP endpoint (generated from the registry)

`POST /api/mcp` (`src/app/api/mcp/route.ts`) is a stateless Streamable HTTP MCP server built on
`@modelcontextprotocol/server`. `src/lib/mcp/operations.ts` turns the OpenAPI document into tools:
one per operation that has `x-required-scope`, BearerAuth security and no `x-mcp.exclude` (session-only
and public operations drop out by themselves); `$ref`s are inlined; the tool name is the `operationId`.
Zero business logic and zero hand-written tools: **a new v1 operation becomes an MCP tool through its
registry entry**; hide one with `mcpExclude: true`.

- Auth: `Authorization: Bearer <API key>` only, via `authenticateApiKeyPrincipal` (panel session cookies are
  refused and never forwarded). A key sees the operations `hasScope` allows (same rule as the API).
- Each tool call is an HTTP request to this same process (`SELLF_INTERNAL_URL`, default
  `http://127.0.0.1:$PORT`, never a Host-derived address) at `/api/v1/...` with the caller's Authorization
  and client-IP headers, so scopes, rate limits, demo mode and audit are the API's. The MCP request itself
  also counts once against the key's rate limit. API status ≥ 400 → `isError` with the API's JSON.
- `?mode=compact` exposes `search_operations` + `call_operation` (full scope ≈ 100 tools, ~190 KB).
- Tests: `tests/unit/lib/mcp/` (generation, scope, compact, `$ref`, docs recipes vs schemas),
  `tests/unit/api/mcp-route.test.ts` (auth boundary, forwarding), `tests/api/mcp.test.ts` (official SDK
  client against the running app). OAuth (Claude.ai / ChatGPT connectors) is not implemented yet.

The 202 response for `start_upgrade` includes the token and its server log path (`log_file`) in `UpgradeStartResponse`.

For `POST /payments/export`, the license and hourly quota errors keep their v1 codes and include
`error.details.reason` with one item, `license_required` or `rate_limited`, respectively.

DELETE /coupons/{id} returns 409 CONFLICT with error.details.reason containing affiliate_bound for a partner binding or order_linked for an order reference, including unpaid orders.

Payment list and detail include `is_test_payment`. Payment statistics exclude known test orders and refunds unless requested with `includeTest=1`.
