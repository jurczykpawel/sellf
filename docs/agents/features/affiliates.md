# Affiliates

Phase 1 attributes one-time paid orders through existing coupon redemptions, without
checkout metadata changes. The affiliate tables are `affiliate_programs`,
`affiliate_program_versions`, `affiliate_memberships`, `affiliate_membership_events`,
`affiliate_rules`, `affiliate_coupon_bindings`, `affiliate_commissions`,
`affiliate_ledger`, `affiliate_payouts`, `affiliate_payout_allocations`, `affiliate_work`,
`affiliate_cocreator_rules` and `affiliate_creator_terms`. Program versions and membership events preserve accounting history;
the ledger and commission snapshots are immutable. A commission's `paid_at` and `eligible_at` count from `payment_transactions.paid_at` (a transfer matures from the
booked payment, not from the order), else from the coupon redemption. Never use audit-log retention as
an accounting source. Affiliate projections exclude buyer data.

Redemption/payment triggers enqueue `sync(payment_id)` transactionally. The worker
(`admin-panel/src/lib/affiliates/sync/worker.ts`) claims leases and applies generations
through service-only RPCs. Orders paid outside Sellf (provider kind `external`, history import)
are never enqueued (`affiliate_enqueue`), also after a recorded refund. Configure a separate minute cron with `CRON_SECRET`:

```cron
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$SELLF_URL/api/cron?job=affiliate-sync" > /dev/null
```

StackPilot deployment does not install this schedule. See the EN/PL operator guide
in `docs-site/src/content/docs/configuration.md`. Admin commission processing warns
when pending work is overdue by more than 15 minutes and offers reason-required, audited retry
for failed work through `affiliate_work_retry`; the actor always comes from the session.
Missing net snapshots must be repaired before retry. Never manually edit queue generations.

**Co-creator share (11.1, W220).** Besides coupon commissions (`kind='referral'`), the seller can give one
person a fixed share of a one-time product (`affiliate_cocreator_rules`, append-only revisions per product,
`member_id NULL` = removed; commissions with `kind='cocreator'`, `cocreator_rule_id`, no rule/binding).
Rules: the share is ADDED to a partner commission on the same line (also for the same person: 20% + 10% = 30%);
percent of the line net or a fixed amount (capped at the net); subscriptions never; the rule in force at the
checkout session time decides, so assignments never apply to earlier purchases; refunds and disputes reverse it
through the same correction loop. A `partially_refunded` order is a paid order for both kinds. When the refunded
amount grew since the last sync and the ledger of a commission (manual adjustments included) holds more than the
commission of the money kept, the sync adds a negative `manual_adjustment` (key `refund:<commission>:<generation>`);
an adjustment made after the refund stays. The person needs an account (assignment by e-mail via
`affiliate_cocreator_set`; a non-empty `display_name` that differs from the saved one renames the membership,
`version+1`, membership event and `affiliate_audit` old/new in the same call); a person who never applied gets a membership with `is_partner=false` (no partner
terms, cannot own coupons; applying later upgrades the same row to `is_partner=true, status='pending'` for the seller to
approve; co-creator shares keep accruing while pending, payouts wait for approval). Payouts include co-creator entries only after
the person accepts the separate creator terms (`affiliate_creator_terms`, newest row current;
`affiliate_creator_accept`, stored as `creator_terms_version/creator_accepted_at`); positive partner entries keep needing an
enabled program, while deductions from already-paid commissions always count. One rule
(`affiliate_entry_eligible`) decides entries for preview, reservation and CSV export (`affiliate_payout_exportable`). Paid line inserts of a co-creator product enqueue `affiliate_work`
(`affiliate_cocreator_candidate`); unpaid orders are queued by their later status change. Panel: product "Sales and
settlement" (co-creator), Affiliate program (creator terms), Partner earnings `/my-affiliate` (acceptance). API: `/api/v1/products/{id}/cocreator`.
`commission.*` webhooks carry `commission.kind`. Migration `20261118000000_release_2026_12_0.sql`.

Lock order: payment IDs ascending → member/currency advisory lock → commission/payout.
Triggers enqueue under the payment lock without taking the member lock. Shared SQL
preview/aggregate rules govern reservation and portal balances. The server resolves the
current configured Stripe key mode and passes it to the service-only SQL functions; only
matching commissions enter balances, reservations and CSV. Each payout retains its mode,
including after an instance mode change. Test and live reservations remain independent. Unlimited-refund snapshots have no payout release path,
including through manual adjustments. CSV is a private same-origin download with audit;
it never marks a payout paid. Mark-paid requires external bank/document references.

`getApplicationProgram` returns only `enabled: false` plus the caller's own `applicationStatus` for a switched-off program (no terms). Payout choices carry the member's e-mail (`lib/affiliates/member-emails.ts`) and `PayoutPanel` shows e-mail and code in the picker and above the amount.

## Own purchases, reserved codes

Self referral compares `affiliate_email_key()` (lower case, no spaces, no `+part`; gmail/googlemail: no dots, one domain) in `affiliate_apply_sync`; booked commissions are not recomputed. `affiliate_apply` and `applicationSchema` refuse `creator-` codes. `affiliate_creator_accept` and its action need a confirmed address.
