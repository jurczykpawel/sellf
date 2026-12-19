# History Import

Moves orders, customers and access from a previous shop into Sellf over API v1 / MCP (RFC W410, release 2026.12.2).
User docs: `docs-site/src/content/docs/import-history.md` (EN) and `pl/import-history.md`. All SQL is in
`supabase/migrations/20261214120000_release_2026_12_2.sql` (sections W412, W414, W415, W417, W421, W426).

## Data model

- `payment_providers` registry (`stripe` gateway, `bank_transfer` offline, `import` external). `payment_transactions.payment_provider`
  references it; code asks for the behaviour class with `providerKind()` (`lib/payments/providers.ts`), never the id.
  A parity test keeps the TS map equal to the table.
- Imported order = `payment_transactions` row with `payment_provider='import'`, `import_batch_id`, `source_system`, `source_ref`,
  optional `source_gateway` and `provider_payment_ref`; unique `(source_system, source_ref)`. `settled_via` NULL,
  `refund_policy_is_refundable=false`, `fulfillment_pending=false`, `created_at` = source `placed_at`.
- `import_batches` (open → completed | reverted; `summary` = report at completion, `summary.reverted` = report at revert plus `removed`)
  and `import_items` (one row per item result; `created` rows are the only record of what a batch made, with `target_state`
  for revert checks). RLS: service role full, admins read; writes only through SECURITY DEFINER RPCs that require the service role.
- Access: `grant_source='import'`, dates from the source; order access is written to `access_terms` like a purchase,
  standalone access to `independent_access`. Past ends get `expiry_notified_at` (no `access.expired` from the past).

## Data flow

1. `POST /api/v1/imports` → batch. `POST /imports/:id/items` (≤100 items, ≤1 MB): `lib/imports/api.ts` validates each item,
   creates missing accounts with `auth.admin.createUser` (confirmed, no mail, `app_metadata.sellf_import`), then calls
   `import_history_items(batch, items, dry_run)` — one transaction per request, retried on deadlock. Dry run raises an
   exception sentinel (`SFDRY`) inside a block: same answers, nothing kept, no accounts, **order numbers consumed** (sequence never rolls back).
   Customer items run first (results keep input order; `import_items` rows are in processing order). Buyer language (B2):
   `import_history_customer` sets `raw_user_meta_data.locale` from item `locale` when the account has no pl/en one
   (read by `buyer_mail_locale`); `import_history_order` saves the account language in `payment_transactions.metadata.locale`
   (read by `savedOrderLocale` for webhooks). `profiles.preferred_language` is unused by mails and webhooks.
2. Idempotency key `(source_system, kind, ref)`: same content hash → `unchanged`, other content → `conflict:content_differs`; never overwritten.
3. `sellf.import_batch` (transaction-local) silences `access.granted/revoked`; orders are inserted settled so no order events.
   Exception kept by owner decision 15.12: a new account claiming an earlier guest purchase sends `access.granted` (`on_auth_user_created`).
4. `POST /imports/:id/complete` → `complete_import_batch`: summary + exactly one `import.completed` (dedup key per batch).
5. `POST /imports/:id/revert` → `revert_import_batch`: locks batch → orders → access; refuses with blockers
   (`import_revert_blockers`: refund, refund request, Sellf invoice, dispute, license, changed order/access, account signed in);
   otherwise deletes access/invoices/lines/orders/items and stores the pre-revert report in `summary.reverted`.
   The route deletes the batch's accounts unless `import_account_retention` says `signed_in` / `has_data_outside_import`.
   A repeat on a reverted batch only retries account deletion. `GET /imports/:id` of a reverted batch answers `summary.reverted`.

## Panel (W426)

- `lib/imports/origin.ts` names the origin: "Import · {source_system} · {source_gateway} · #{source_ref}" in
  `PaymentTransactionsTable` (list + details) and `OrdersTable`; `GET /api/v1/payments(/:id)` return the three `source_*` fields.
- Search: `search_payment_transactions` matches `source_ref` exactly (case-insensitive, optional `#`) even when identifiers
  are off; `/api/admin/orders` matches a typed number against `order_number` OR `source_ref`. Orders type `import`
  comes from the provider kind (`lib/orders/merge.ts`); standalone imported access (`grant_source='import'` with
  `independent_access` set) is listed under the same type without an order number. An imported order's access
  (`independent_access` NULL) is never listed separately (`IMPORTED_ORDER_ACCESS_EXCLUSION`, also on the search RPC).
  Known edge: a later free/service grant on that row sets `independent_access` while `grant_source` stays `import`,
  so it then appears as standalone imported access.
- Invoice: `InvoiceSection issuable={kind !== 'external'}` shows the imported invoice (number/link) with `invoicing.notIssuable`
  and no issue/correct buttons; `issueInvoiceForTransaction` and `record_invoice_correction` refuse external orders.
- Refund: `refundMethod()` → `external` → recorded refund (`record_transfer_refund`, `bank_transfer_sent: true` over API;
  without it `external_refund_not_confirmed`, text per method from `lib/refunds/confirmation.ts`),
  `refund.method: "external"` in webhooks, never Stripe. Dashboard revenue counts imports by source date (RFC decision).

## Invariants

- No mail, invoice, commission, reminder, seat reservation, license, attribution-by-Sellf or buyer refund request for an import
  (guards: RFC W410 §5, tests in P2/W414).
- No customer-specific code paths: imports use the standard Sellf structures (order_details modules, invoices, attribution).
- `import.completed` is the only webhook an import sends (plus the guest-claim exception); revert sends none.

## Tests

- DB: `tests/unit/import-history-items.integration.test.ts`, `import-guards.integration.test.ts` (P2 guards), `import-complete-revert.integration.test.ts` (incl. 42501 for every service-role RPC),
  `import-history-panel.integration.test.ts` (source-number search, correction refused).
- API: `tests/api/imports.test.ts`, `import-complete-revert.test.ts`, `import-history-quiet.test.ts`, `admin-orders.test.ts` (import type + `#ref` search).
- E2E: `tests/import-history.spec.ts` (API batch → search `#ref`, origin label, invoice without buttons, recorded refund, Orders/Import),
  `tests/import-order-admin.spec.ts`.
