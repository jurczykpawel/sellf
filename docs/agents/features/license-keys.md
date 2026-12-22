# License keys (sell licensed digital products)

Sellers can issue ECDSA-signed license tokens to buyers on purchase, verified
**offline** with the seller's public key (no callback at verify time). Distinct
from `src/lib/license/verify.ts`, which licenses Sellf-the-product itself.

**Flow:** a seller turns on "Issue a license key on purchase" per product
(Settings → System holds their keypair; products carry `issue_license_on_purchase`,
`license_tier`, `license_duration_days`). On a completed Stripe purchase the webhook
calls `issueLicense`, which signs a token (`payloadB64url.sigB64url`, claims
`{v,kid,product,email,order,tier,iat,exp}`) and records it in `issued_licenses`
(idempotent per order). The token rides on the `purchase.completed` webhook payload
(`licenses[]`) and on `license.issued` (`licenseKey`) for delivery. At send time `license.issued` and
`license.updated` take `licenseKey` and `license.expiresAt` from the same current row (`enrichBuyerWebhook`). Buyers verify it against
the seller's public keys from `GET /api/licenses/jwks?seller=<id>`.

**Free bundles:** On a new grant (zero price or full discount), `emitFreeAccessLead` resolves
bundle components and calls `issueLicensesForOrder` under `free_<user>_<bundle>`. Only free grants
log and skip individual issuance failures. Paid orders still propagate errors for retry.
`lead.captured.licenses[]` lists successful keys in purchase format, while `license` refers only
to the claimed product. Single products keep their original payload. `mailOrderLicenses` sends
one mail unless suppressed by the caller or buyer email policy. A repeat claim with active
access skips lead emission and does not backfill missing licenses.

**Planned key change:** generating or uploading a new key retires the previous one
(`is_active = false`) instead of hiding it. `storeSellerKey` encrypts the private key first, then
calls the service-role-only `replace_seller_license_key()` RPC, which takes a per-seller advisory
lock and retires the old key + saves the new one in one transaction (a failed save keeps the old
key signing; concurrent changes end with exactly one active key). JWKS lists the active key first,
then every retired key, so licenses signed before the change keep verifying offline; only the
active key signs. Each JWKS entry is a standard EC P-256 JWK (`kty`, `crv`, `x`, `y`, `kid`,
`alg: ES256`, `use: sig`) plus `pem` (same key, SPKI PEM — used by `sdk.ts` and the docs' verifiers)
and `status` (`active` | `retired`). The token itself is not a JWS (DER signature over the base64url
payload), so JOSE JWT verifiers do not apply. Cancelling a leaked key (and re-signing live
licenses) is not built yet — a retired key still verifies.

**Custody (both supported):** `managed` — Sellf generates the keypair; `byok` — the
seller uploads their own private key. Private keys are encrypted at rest with
`APP_ENCRYPTION_KEY` (same mechanism as Stripe secrets) and never leave the service
role; the public-keys endpoint reads only public material via a `SECURITY DEFINER`
function. Issuance failures leave fulfillment unfinished and request another attempt.

**Pieces:** `src/lib/license-keys/{format,keys,issue,sdk}.ts`, `src/app/api/licenses/jwks/route.ts`,
`src/lib/actions/license-config.ts`, `src/components/ProductFormModal/sections/LicenseSection.tsx` +
`src/components/settings/LicenseKeysSettings.tsx`, migration `20260529000000_license_keys.sql`.
`verifySellfLicense` (`sdk.ts`) is the reference offline verifier sellers can copy.

**Revocation:** licenses verify offline, so a refunded/abused token would work until
expiry. Revocation happens **automatically** on full refund or order cancellation (a transaction
status trigger covers admin actions, API and Stripe webhooks), chargeback, and **subscription end**.
`license_order_references` resolves the transaction UUID, PaymentIntent, session and invoice IDs
without changing signed claims. All licenses of the order, including bumps and bundle components,
are revoked together; partial refunds keep them active. The issuance trigger serializes with the
transaction and records delayed fulfillment as already revoked. Free grants retain their
`free_<user>_<product>` reference and have no payment transaction. A manual grant whose end changes
re-signs (later end, same order) or replaces (earlier end, next order) its license; `updateGrantAccess` mails the
new key after the commit, a re-signed one once per new end (`sendLicenseMail({ renewed })` keys it `order@exp`). On **subscription end**
(`customer.subscription.deleted` revokes the licenses of the subscription's invoices; a cancellation
at period end keeps them valid until then; a subscription ending `unpaid`/`incomplete_expired` revokes them as `expired`) and **manually** via `DELETE /api/admin/licenses/:id`.
All flip `revoked_at` and record `issued_licenses.revocation_reason` (`refund` / `manual` / `order_cancelled` /
`subscription_cancelled` / `expired`; dispute ownership reports `dispute`; the list is `LICENSE_REVOCATION_REASONS` in `license-keys/revoke.ts`), sent as `revocationReason` on
`license.revoked`; `license.*` also carry the Sellf `orderId`/`orderNumber`. Two surfaces then turn the token off:

- **CRL (k-anonymity range query)** — `GET /api/licenses/revoked?seller=<id>&prefix=<hex>`. Every `crlUrl` Sellf hands out
  (API v1 license views, `POST /licenses`, `license.*` webhooks) comes from `licenseCrlUrl()` (`src/lib/license-keys/crl-url.ts`)
  and carries the 4-hex `prefix` of SHA-256 of that license's `order`, so it is callable as given.
  The consumer computes `SHA-256(order)`, sends a short hex **prefix** (4 chars) of that hash,
  and gets back only the revoked hashes in that bucket (via the `seller_revoked_orders(uuid,text)`
  SECURITY DEFINER RPC — **service-role only**, with an internal hex guard so a `%`/`_` can't
  widen the bucket). No full-dump mode, so the revocation count can't be scraped and the server
  never sees the full hash. Never exposes tokens/PII. Consumer side lives in the unified
  ReplyStack/PostStack repo (`src/lib/license/revocation.ts` + `gate.ts`).
- **Revoking one license revokes the whole order (#137)** — the token carries `order`, not the license id, so
  the CRL cannot tell licenses of one order apart (the format stays: it is a contract for outside verifiers).
  So a revoke decided by a person (`revoke_issued_licenses` with `p_actor`: panel `DELETE /api/admin/licenses/:id`,
  API v1 `DELETE /licenses/:id`) revokes **every license of that order** (same `order_id` and original seller) in the
  same transaction: each gets `revoked_at`, its own `audit_log` entry and, through the status trigger, its own
  `license.revoked`. Both routes return the changed ids (`revoked_licenses` / `revokedLicenses`). Automatic paths
  (`p_actor` NULL: refund, subscription end, renewal of one grant) act only on the licenses they name.
  `GET /api/admin/licenses` returns `other_licenses_of_order` and `order_products`
  (`license-keys/order-siblings.ts`); the Licenses screen names those products in its confirmation
  (`confirmRevokeOrder`) before it calls the API. Backlog: carry the license id in the token.
- **`license.revoked` / `license.restored` webhooks** — a license status trigger records both
  events in `business_events` with the same transaction as the license update. The worker
  projects metadata through `license-revoke-webhook-payload.ts`; signed tokens never enter
  the event payload. Subscription and dispatch both require the existing Pro
  `license-revoked-webhook` feature through `EVENT_FEATURE_REQUIREMENTS`.
- **Guest license mail** — a card order has one unclaimed guest purchase. For that same paid order
  `license_mail_is_current` accepts its main product, payment lines and `order_granted_components`.
- **Dispute restoration** — `payment_disputes.revoked_license_ids` records the licenses changed
  by the dispute. `issued_licenses.revoked_by_dispute_id` identifies the current revocation
  owner. `apply_payment_dispute` clears only its own revocations after won or a closed inquiry, atomically with
  access; manual and refund decisions clear ownership even when already revoked. The manual
  revoke RPC records the seller's intent and audit in the same transaction. Older untracked
  revocations remain revoked. The CRL is uncached; consumers refresh their bucket on a status
  notification and verify the original token signature and expiry. CRL order-level manual
  revocations also prevent a dispute from unblocking another license on the same order.

For a deleted Stripe customer, subscription deletion and terminal updates resolve the buyer email
from the Auth account bound by subscriptions.user_id, falling back to the latest paid order with an email
for that subscription, then an empty email if neither has one. Unknown subscriptions are acknowledged without
creating an account. The normal paid-period, license and notification rules still apply on replay.
If the buyer also deleted their Sellf account while unpaid or paused, access is already gone and the
unbound subscription keeps its status without a subscription.canceled notification.
