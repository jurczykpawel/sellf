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
captures successful grants, including add-on overrides and bundle components; since 12.2 a new term is
marked `own` (the order's own period); the 12.2 migration marks the terms recorded at purchase in 12.0/12.1
the same way (their `expiresAt` differs from `grantExpiresAt`, or equal ends with a start no other equal-ends
term of that buyer and product shares), while the 12.0 backfill (equal ends, one shared start = the access
start on every order) stays unmarked; the upgrade changes no access row. After every refund, cancellation,
dispute event and the restore of a refund Stripe failed (`restore_order_after_failed_refund`: the order keeps
its saved term and `grantVersion`, `sellf.restoring_order`) the access end is recomputed from scratch from the
current state (`recompute_product_access`, the only writer of a recomputed end; grants and manual changes
write their own end and are recorded as terms or markers), never from earlier saved terms:
- standing orders (`standing_access_orders`: paid or placed with access, not fully refunded, no dispute
  other than a won one) with `own` terms follow one another as stacked purchases do (from their own start
  after a lapse); a refund therefore removes exactly that order's period, also for purchases made during
  a dispute;
- `independent_access` records kind and position: `add` (a grant that adds a period: free/bundle claim,
  administrator grant) is one more period of the chain; `set` (a deadline set by hand through the panel,
  API, `mutate_access` even with the same end, or a direct UPDATE) with the access `version` it was set at
  is the base: orders with `grantVersion` up to it are part of it, later ones follow it. The trigger
  `retain_independent_access` writes the marker on every such change; order grants (raise the version or
  name their order), subscription-owned rows and the recomputation itself (`sellf.access_recompute`) leave it;
- terms left unmarked (the 12.0 backfill saved the whole known deadline on every order; a single
  equal-ends term gives the same end either way) and independent grants from before 12.2 count once, the
  latest of them, capped at the deadline the access has or had before its open disputes; they are the base
  later orders follow, never summed;
- an active subscription keeps the end of the access it owns (or the end before a dispute that paused
  it); a cancelled one its paid period, unless one of its payments was refunded or is disputed; a bundle
  access no order gave keeps its component's period (capped like the old sources).
With no source the access ends at the start of an open dispute that holds it (paused) or is removed by a
refund unless an administrator's deadline stands. `user_product_access.independent_access` retains the deadline of
manual and order-independent grants. New free extensions retain only their added duration, anchored at the free grant date, without inheriting a paid period. No-op placement transfers record no term and are not remaining access sources. On payment, settle_transfer_product_access grants missing buyer/product terms through the existing grant primitives; transfer_payment context preserves terms already granted on placement. Legacy manual/free rows, and unknown rows without a current subscription/transfer owner, conservatively retain the entire existing deadline as independent access. Legacy placement transfers whose original effect is no longer identifiable retain conservative backfilled terms. Unpaid legacy transfers contribute terms only when the access row belongs to that transfer or its last grant is at or after placement; older unlinked access is not a placement grant. The access trigger captures manual changes through
`mutate_access` for panel/API operations, including unlimited access. Repeating a refund cannot shorten
a later manual grant. Cancelling placement-access transfers and refunding subscription invoices
use the same reconciliation instead of deleting a shared access row. Retained subscription access
is detached from the refunded subscription. Dispute rows are locked before access rows.
The 11.1 migration backfills missing legacy order terms from known access deadlines, including
claimed guest purchases and bundle components. Access owned by another placement transfer or
a subscription is excluded; the current product default cannot disprove historical purchase terms. Historical contributions to a combined deadline
cannot be split, so a matching legacy order conservatively retains the whole known deadline.
Orders without a matching row use the date/duration fallback in EN/PL `custom-checkout.md`.
Grant wrappers preserve the requested unlimited independent grant in a scoped `sellf.independent_permanent` context; finite grants that add no days to permanent paid access create no extra period. New independent grants store their own grantedAt, so later paid grants cannot move the component-period start. Order terms also capture actually granted bundle-add-on components, and revocation includes saved buyer/product keys or transfer-owned rows. Reopening a cancelled transfer clears obsolete terms before its new paid grant.

Imported access (`grant_source = 'import'`) keeps its source dates; `zz_mark_imported_expiry_notified` (BEFORE INSERT only) sets `expiry_notified_at` when the end date is already past, so the expiry job never announces a historical expiry. The import RPC only inserts grants, never updates existing ones (`access_exists` conflict).
