# Outbound webhook delivery

`WebhookService.trigger()` persists one `webhook_logs` delivery per
order/event/endpoint before HTTP dispatch. `purchase.completed` uses the PI (or
CS for orders without a PI), or the transaction UUID for offline orders; `invoice.paid` uses `invoice.stripeInvoiceId`.
The queue row UUID is the top-level payload `id` and `X-Sellf-Delivery-Id` header.
Automatic and manual retries reuse that ID. Endpoint URL changes stamp `url_changed_at` and close older scheduled deliveries. `webhook_delivery_target` resolves the current eligible destination immediately before dispatch; queued business events retain their original creation date. Manual retry operations require an admin panel session and return 409 for earlier destinations. Receivers must **deduplicate on this
id** and verify the existing signature against the raw body. Delivery is at least
once; an accepted request can be retried after an interrupted sender.

`payment_transactions.fulfillment_pending` defaults to false, so existing and
directly inserted completed orders count as fulfilled. Payment completion sets it
to true atomically; successful license issuance and durable delivery preparation
clear it independently of access granting.
All paid-order completion paths resume unfinished fulfillment. Invoice retries
also recover missing access and delivery. Endpoint customization cannot replace
or remove the envelope `id`. The retry worker leases rows through the existing
queue; interrupted attempts remain due after the lease expires.

Rotating an outbound secret uses `POST /api/v1/webhooks/:id/rotate-secret`
(admin session or `webhooks:write` API key). `rotate_webhook_secret()` replaces it
and records a secret-free audit entry atomically. Rotated secrets use the
`enc:v1:` AES-256-GCM storage format in `webhook_endpoints.secret`; the dispatcher
also accepts existing plaintext secrets. Only the rotation response returns the
new plaintext value; subsequent API reads return an empty `secret`. There is no
grace period. Receivers must update their verification secret immediately.

<!-- Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged. -->

### Integrations: webhooks, not direct integrations

Sellf does **not** build direct integrations with external systems (invoicing, CRM, mailing, accounting…) — every
system has too many cases to support. Sellf emits a signed webhook for **every** business event and status change
(order placed / awaiting payment / paid / completed / overdue / cancelled, refund, dispute, subscription lifecycle,
lead, license…), and each seller builds their integration on top (n8n, Make, own code). The payloads are a contract
from the receiver's side: a receiver must be able to act on them alone (IDs, statuses, amounts, periods, links).
The existing `InvoiceProvider`/Fakturownia stays for sellers who want it, but no new direct integrations.

### Committed business events

`public.business_events` records access, seat and abandoned-order transitions in the same transaction as the change.
One shared producer (`capture_business_event`) includes saved dates, state transitions, actor and reason, including guest claims.
Administrative access mutations use `mutate_access` so actor context and data changes commit together.
`src/lib/services/business-events.ts` leases these records and hands them to the existing signed webhook queue with stable keys.
Instrumentation starts the production worker every 30 seconds; `/api/cron?job=business-events` is the external scheduler entry point.
The same worker captures natural access expiry, including renewed grants; test fixtures and builds do not start its timer.

Product CRUD uses `capture_product_lifecycle_event` and the same outbox for
`product.created/updated/deleted`. `product_catalogue_snapshot` defines public fields and
minor-unit prices; `products.webhook_revision` is database-owned. No-op/protected-only
writes are silent. Product routing is saved before cascading deletes; the worker removes
internal routing metadata before signed delivery. See docs-site webhooks PL/EN.
