# Temporal Access Control

Products can have:
- `available_from`, `available_until`: Publication windows
- `auto_grant_duration_days`: Default duration for granted access

User access can have:
- `access_expires_at`: Individual expiration
- `access_duration_days`: Track access duration

All enforced at database level in RLS policies and access check functions.

`payment_transactions.access_terms` records each buyer/product grant's own start and end,
independently of the combined `user_product_access` deadline. `record_order_access_term`
captures successful grants, including add-on overrides and bundle components; a new term is marked `own`
(the order's own period). Both shapes the rule reads are built only by `access_order_term` (order term:
`grantedAt`, `expiresAt`, `own`, `grantVersion`, `grantExpiresAt`, `accessId` = the access row it was granted onto) and `access_independent_grant` (`kind`
`add`/`set`, `grantedAt`, `expiresAt`, `version`), used by `record_order_access_term`, the history import
(`import_history_order`, `import_access_row`: imported order = `own` term, imported standalone access = `add`)
and `retain_independent_access`; the CHECKs `payment_transactions_access_terms_shape` and
`user_product_access_independent_access_shape` refuse any other shape (23514), so no write path can leave
data the rule does not read. The 12.2 migration moves older data into the same shapes, so the rule has no
branch for it: every unmarked order term becomes `own` as saved, and an `independent_access` without a kind
(12.0 backfill, 12.1 grants and deadlines set by hand) gets its version and kind from one `audit_log` write: the
latest write of that row that gave it its present `independent_access` (lowest version on a tie); version = the
row's version before that write (start = its `grantedAt`, else the access start). When the grant's end was the
whole access end that write left (a deadline set by hand, the 12.0 backfill, a new access) it becomes a `set`
deadline (owner's decision W425f, W425g): a refund or dispute of an order bought before it leaves it, every order
bought later (also on 12.0/12.1) follows it. When it was shorter (the 12.0/12.1 trigger kept only the period a
grant without an order added to a live access: a free or bundle claim, a 100% coupon with a bump) it becomes `add`
and covers no order (W425h). With no audit record (365-day retention, or `cleanup_audit_logs` run by hand) it is
`set` at version 0, so every order adds its period after it, in the buyer's favour (owner's decision, W425r6
ŚREDNIE-2: a deadline shortened before older orders is then extended by them after a refund). Each unmarked order
term gets the `accessId` of the access row whose audited state (version and end) it saved, else the buyer's
current access, else none (the nil uuid: the access was revoked). The CHECKs also refuse dates the rule cannot
read (`private.access_date_valid` through `private.access_record_dates_valid`/`private.access_terms_dates_valid`:
an ISO 8601 date and time with its offset, finite, so not `infinity`, `now`, `today`, `epoch` or a date without an
offset) and an order term without `accessId`. The validators live in the `private` schema, which the API does not
serve; USAGE and EXECUTE for authenticated and service_role, which write rows (an administrator's order UPDATE
runs the CHECK as authenticated), none for anon. No heuristics: two backfilled 12.0 orders that each saved
the whole deadline now count it each (60 + 60), the owner's choice of the simplest migration; the upgrade changes
no `access_expires_at`. After every refund, cancellation,
dispute event and the restore of a refund Stripe failed (`restore_order_after_failed_refund`: the order keeps
its saved term and `grantVersion`, `sellf.restoring_order`) the access end is recomputed from scratch from the
current state (`recompute_product_access`, the only writer of a recomputed end; a transfer refund and a participant's refund
recompute bundles before their components, which ask for the bundle's state; grants and manual changes
write their own end and are recorded as terms or markers), never from earlier saved terms:
- standing orders (`standing_access_orders`: paid or placed with access, not fully refunded, no dispute
  other than one `dispute_kept_by_seller` accepts: won or a closed inquiry) with `own` terms on this access row (`accessId`; revoking an access ends the part of
  every order in it, so an access given anew starts without them, natively and after the migration alike; a
  failed refund that restores an order onto an access given anew records its term on that access) follow one another as stacked purchases do (from their own start
  after a lapse; a period bought on top of the paid time of a cancelled subscription follows that time, seen from the
  term's `grantExpiresAt`); a refund therefore removes exactly that order's period, also for purchases made during
  a dispute;
- `independent_access` records kind and position: `add` (a grant that adds a period: free/bundle claim,
  administrator grant) is one more period of the chain; a component of a bundle granted by hand is instead linked by
  `bundle_manual_components`: one more period of the chain that never reaches beyond the bundle access's present end
  and disappears with it (see [order placement](order-placement-and-checkout.md#a-bundle-granted-by-hand)); `set` (a deadline set by hand through the panel,
  API, `mutate_access` even with the same end, or a direct UPDATE) with the access `version` it was set at
  is the base: orders with `grantVersion` up to it are part of it, later ones follow it. The trigger
  `retain_independent_access` writes the marker on every such change; order grants (raise the version or
  name their order), subscription-owned rows and the recomputation itself (`sellf.access_recompute`) leave it;
- an active subscription keeps the end of the access it owns (or the end before a dispute that paused
  it); a cancelled one its paid period, unless one of its payments was refunded or is disputed; a bundle
  access no order gave keeps its component's period, capped at the deadline the access has or had before its open disputes.
With no source the access ends at the start of an open dispute that holds it (paused) or is removed by a
refund unless an administrator's deadline stands. `user_product_access.independent_access` retains the deadline of
manual and order-independent grants. New free extensions retain only their added duration, anchored at the free grant date, without inheriting a paid period. No-op placement transfers record no term and are not remaining access sources. On payment, settle_transfer_product_access grants missing buyer/product terms through the existing grant primitives; transfer_payment context preserves terms already granted on placement. Manual/free rows and unknown rows without a current subscription/transfer owner got their whole 12.0 deadline as `independent_access`, which 12.2 makes a `set` deadline (see above). Legacy placement transfers whose original effect is no longer identifiable got the known deadline as their term, counted as their own period since 12.2. A 12.0 write that joined a manual deadline with a later added period, with an order between them, counts the added period from the deadline's start after the upgrade (90 days, not 60 after the order's refund): accepted by the owner 16.12, in the buyer's favour, pinned by a test in repeat-purchase-periods.integration.test.ts. Unpaid legacy transfers contribute terms only when the access row belongs to that transfer or its last grant is at or after placement; older unlinked access is not a placement grant. The access trigger captures manual changes through
`mutate_access` for panel/API operations, including unlimited access. Repeating a refund cannot shorten
a later manual grant. Cancelling placement-access transfers and refunding subscription invoices
use the same reconciliation instead of deleting a shared access row. Retained subscription access
is detached from the refunded subscription. Dispute rows are locked before access rows.
The 11.1 migration backfills missing legacy order terms from known access deadlines, including
claimed guest purchases and bundle components. Access owned by another placement transfer or
a subscription is excluded; the current product default cannot disprove historical purchase terms. Historical contributions to a combined deadline
cannot be split, so the 11.1/12.0 backfill saved the whole known deadline on each matching order; 12.2 counts each as its own period (see above).
Orders without a matching row use the date/duration fallback in EN/PL `custom-checkout.md`.
Grant wrappers preserve the requested unlimited independent grant in a scoped `sellf.independent_permanent` context; finite grants that add no days to permanent paid access create no extra period. New independent grants store their own grantedAt, so later paid grants cannot move the component-period start. Order terms also capture actually granted bundle-add-on components, and revocation includes saved buyer/product keys or transfer-owned rows. Reopening a cancelled transfer clears obsolete terms before its new paid grant.

Imported access (`grant_source = 'import'`) keeps its source dates; `zz_mark_imported_expiry_notified` (BEFORE INSERT only) sets `expiry_notified_at` when the end date is already past, so the expiry job never announces a historical expiry. The import RPC only inserts grants, never updates existing ones (`access_exists` conflict). A later purchase and its refund or dispute remove only that purchase's period: an imported 30-day order stays 30 days, an imported access without an end stays without one (`import-access-terms.integration.test.ts`).

## Access renewal after expiry

At `access_expires_at <= now()` access has expired in SQL, `filterActiveAccess` and `decideProductAccessOutcome`.
The server calls `getAccessRenewalOffer(productId)` in `lib/access/renewal.ts`. It obtains the confirmed user from
`auth.getUser()` and calls the service-only `access_renewal_offer(p_user_id, p_product_id)`. The result is
`{access_id, access_version, unit_price, currency, duration_days}` or `{reason}`. A failed read yields no offer.
The [checkout](order-placement-and-checkout.md#access-renewal-checkout) uses the offer for explicit renewal requests.
The shared `private.renewal_access` checks the account and period independently of the current product settings.
For a paid pending order, `_complete_stripe_payment_with_holds` checks that right under lock against the
saved access ID and version. A missing or changed right puts the payment on the reconciliation list
(`renewal_access_changed`) without granting a period. Further deliveries keep that decision. Already
completed orders follow normal deduplication. A full refund of such a held payment abandons its pending order, so
the buyer can [check out again](order-placement-and-checkout.md#access-renewal-checkout). Only the owner's
functions call `private.renewal_access` and `private.lock_renewal_access`; `service_role` has no EXECUTE.

`_order_grant_and_record` passes the saved main line duration, including inherited days, to
`grant_product_and_bundle_components`. The new period starts at grant time. Product edits and the sale
deadline after payment leave the agreed term intact. License duration follows `license_duration_days`.
A full refund or lost dispute removes only this source. A win restores its original term.

- Require the account's own expired row and a finite end at or before now from
  `access_entitled_end(user, product, NULL)` with `live = false`. Revocation removes the row. A component needs
  its own grant. An open unresolved dispute blocks the grant by ID in the snapshot or the order term, including
  disputes opened after expiry. A partial refund leaves the period in place.
- For products with renewal enabled, `revoke_order_product_access` keeps the row when a full refund leaves a
  valid expired period. Recalculation can set the row's end to the start of the refunded grant. In that case
  the earlier period must have ended before that start. A zero-length grant alone never qualifies.
- The active, unarchived product must have reached `available_from`. At and after `available_until` only
  `renewal_after_sale` allows renewal. The ordinary purchase window and `allow_repeat_purchase` stay independent.
- `validate_product_renewal` and the product DTO check the merged settings. When enabled, require a fixed-price
  one-time product with 1–3650 days, a single unit and no participants, event, tip jar or whole bundle.
  Null price follows the current price including active sales (`is_sale_price_active`, as in `getEffectiveUnitPrice`),
  so a set `sale_price` must be chargeable too, also after the sale ended or sold out. The trigger fires only for the
  columns it checks: refunds and sale counter changes never fail on it.
  Null duration uses `auto_grant_duration_days`. A free product requires an explicit paid renewal price.
- Refusals besides the ones above: `free_available` (the product is on ordinary sale at 0, so the free claim comes
  first; after `available_until` the offer works as usual) and `payment_pending` (the only source of the expired access
  is a transfer still awaiting payment; another paid order or a grant by hand keeps the offer).
- A deadline the seller moved into the past still allows renewal; removing the access blocks it. A refund made before
  renewal was enabled deleted the row with its earlier period, so that buyer gets no offer.
- A refund that keeps the row sends `access.updated` (`statusAfter: "expired"`), no `access.revoked` or `access.expired`.
- Tests in `tests/unit/access/renewal*.test.ts` and `tests/api/product-renewal.test.ts`.

### Renewal screens

- In the product editor, **What the buyer gets** → **Access renewal** uses the merged product validator.
  The editor remembers the currency of an explicit amount until it is retyped or cleared.
- `getExpiredAccess()` reads the signed-in buyer's expired rows separately, newest first. It projects translated
  names and decisions for `ExpiredAccess`, shared with `ProductExpiredState`. The active count stays independent.
  An offer, open dispute or unpaid transfer can resolve an expired product before the sale-window 404.
  The separate `repurchase=1` path remains for an expired key with active access.
- `/{locale}/checkout/{slug}/renew` is dynamic and noindex. Only a fresh offer opens the shop form.
  The receipt returns to the product and the granted date, skipping the ordinary post-sale redirect.
  See [Access renewal](../../../docs-site/src/content/docs/access-renewal.md) and `tests/access-renewal.spec.ts`.

## Access from a subscription

`subscription_can_open_access(id)` is the only rule for opening access: status `active` or `trialing` and not
`subscription_access_blocked(id)` (revoked by hand, or a payment refunded in full, `disputed`, or under a dispute
the seller has not won; a partial refund does not block). It is asked by the event handlers (through the trigger
`keep_refunded_subscription_access_ended`, which refuses a new link to a blocked subscription), by the choice of a
second subscription when one ends, and by `handle_user_email_confirmation`.

The end of a subscription is one call, `release_subscription_access(access_id, subscription_id, paid_until)`:
another subscription that can open access takes the row over; otherwise, when `access_entitled_end` finds another
source that lasts longer than the paid period, the row leaves the subscription and is recomputed; otherwise the row
ends at `paid_until`, or is deleted when there is no paid period.

`mutate_access('revoke')` sets `subscriptions.access_revoked_at` on the account's running subscriptions of that
product and on cancelled ones with a paid period left. A grant by hand clears it. A subscription bought afterwards is
not marked. Revoking access does not by itself cancel the subscription.

The panel can cancel it first (`DELETE /api/users/{id}/access?end_subscription=true`; API v1 and MCP cannot). GET marks
an entry `charges_subscription` when `chargingSubscriptions` (`src/lib/services/subscription-end.ts`) finds one:
`trialing`, `active`, `past_due`, `unpaid` or `paused` without `cancel_at_period_end`. The route writes
`subscription_cancel_requested`, cancels each in Stripe at once, then revokes. A Stripe error keeps the access (502
`SUBSCRIPTION_CANCEL_FAILED`); one Stripe does not have is ended locally and reported once. The webhook may remove the
access before the route does, so a missing row is success and the grant's license links are read beforehand.
Tests: `tests/unit/end-subscription-charges/`.

An event that only ends a stored subscription (`canceled`, `unpaid`, `incomplete_expired`) applies to the stored
account and product whatever the Stripe price, metadata, or customer (also deleted or without an e-mail) now say.
Tests: `admin-panel/tests/unit/subscription-access/`.

## Unpaid renewals and subscription terms

- `past_due` / `paused`: `applyUnpaidGrace` (subscription handlers) takes the last paid period from paid invoices
  (`current_period_end` moves forward at the renewal attempt) and calls `apply_subscription_payment_grace`, which stores
  `subscriptions.unpaid_access_expires_at` = paid end + `products.payment_grace_days` and runs `recompute_product_access`.
- The trigger `settle_subscription_state` reopens the access on `active`/`trialing` and clears
  `cancel_scheduled_by_buyer` once no end is scheduled. Only the buyer's cancel route sets that flag.
- One trial per product and buyer: `eligibleTrialDays` (`src/lib/subscriptions/trial.ts`), at both checkouts and again
  in `update-payment-metadata` for a guest whose address was unknown at opening (409 `trial_used`).
- Tests: `tests/unit/subscription-terms/`.
