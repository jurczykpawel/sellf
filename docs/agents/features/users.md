# First User Admin Assignment

- Registration gives no role. After a sign-in, `completeSignIn` (link and GitHub) calls `claimFirstAdmin` (`src/lib/auth/first-admin.ts`) → `claim_first_admin()` (service role only): under an advisory lock, the `audit_admin_users` trigger writes the `audit_log` entry in the same transaction.
- It assigns the role only when `admin_users` is empty and the account's address is confirmed, and:
  - `SELLF_ADMIN_EMAIL` set → the address equals it (case and outer spaces ignored); an invalid value stops a production start;
  - unset → no account was confirmed before this one (`email_confirmed_at`, then id), so parallel first sign-ins give one admin, and this one was confirmed within the last hour.
- Restoring the panel of a shop that lost its last admin: set `SELLF_ADMIN_EMAIL`, restart, sign in (no time limit on that branch).
- Tests: `tests/unit/auth/first-admin.integration.test.ts`. Tests and seeds give themselves the role with an explicit `admin_users` insert.
- Admin status is a row in `public.admin_users` (checked via `public.is_admin()`), not a `user_metadata` flag; admin status is cached in session for performance
- **Restoring an admin manually** (e.g. the last admin was removed by mistake): insert a row for that user as the service role — `INSERT INTO public.admin_users (user_id) VALUES ('<user-uuid>');` via `docker exec -i supabase_db_sellf psql -U postgres` locally, or the Supabase SQL editor / service-role client in production. There is no self-service UI for this by design.

# Account rules on `auth.users`

Triggers in `20261222120000_release_2026_12_6.sql`, tested on the real Auth server by `tests/unit/auth/address-ownership.integration.test.ts` (run it also when the Auth version changes):

- `clear_password_on_first_confirmation`: the first confirmation of an account that was sent a confirmation mail clears `encrypted_password`. Accounts created with `email_confirm: true` keep theirs.
- `drop_sign_up_name` (same condition, at commit: Auth writes the metadata it holds in memory after confirming): removes `full_name`, `name` and `avatar_url` set before the confirmation. `handle_new_user_registration` copies them to the profile only for a confirmed account; accounts confirmed without a mail (administrator, import, Google, GitHub) get them in `handle_user_email_confirmation`. A stranger's unconfirmed sign-up followed by the owner's Google sign-in therefore leaves the profile without a name.
- Profile fields are limited by `ProfileUpdateDTO` and by the `profiles_field_limits` constraint (500 characters, no control characters, `avatar_url` 2048; `NOT VALID`, so older rows do not block an upgrade, but such a row must be shortened the next time it is saved).
- `end_sign_ins_on_address_change`: a changed address clears the password and deletes the sessions, passkeys and identities other than `email`. Issued access tokens stay valid until they expire (`jwt_expiry`).
- `keep_administrator_password`: at commit, a password written by Auth while an earlier session of the account remains is refused. The admin API ends all sessions with the change, so its passwords are kept; SQL and seeds are not checked.

# Deleting a User

**Reverting a history import** (`POST /api/v1/imports/:id/revert`) is the only code path that deletes users: after `revert_import_batch` commits, `deleteImportAccounts` (`src/lib/imports/api.ts`) calls `auth.admin.deleteUser` for the accounts the batch created (`app_metadata.sellf_import.batch`) that never signed in and hold nothing outside the batch (`import_account_retention`: no order, access, admin row, claimed guest purchase, refund request, subscription or its checkout answers, Stripe customer, license, coupon redemption or partner membership), checked again right before each deletion. Others are kept and listed; a failed deletion is listed and retried by repeating the revert.

There is no in-app "delete my account" flow. An operator deletes a user from Supabase Auth directly — the dashboard's "Delete user" button, or `auth.admin.deleteUser(id)` from a service-role client — for example to fulfil a GDPR erasure request.

Every table that references `auth.users(id)` falls into one of two buckets (see `supabase/migrations/20260924000000_access_scope_tightening.sql`, "Account deletion" section):

- **Kept, with the reference set to NULL** — financial and legal records that must survive the account: `payment_transactions` (including `refunded_by`), `refund_requests` (including `admin_id`), `product_price_history` (Omnibus Directive price-history compliance), `audit_log` (`user_id` and `performed_by`), `admin_actions`, `issued_licenses` (license issuance history — `seller_id`), `seller_license_keys` (the seller's signing keypair — `seller_id`), and `subscriptions` (`user_id`, once the subscription has ended — see below). Each of these already stores an independent snapshot (amount, e-mail, product, timestamps), so nulling the account reference loses no financial or audit detail. `consent_logs` has no foreign key at all and is never touched.
- **Removed with the account** — pure per-account data: `profiles`, `user_product_access`, `video_progress`, `admin_users` (and anything that cascades from it, e.g. that admin's `api_keys`), `stripe_customers`, `seller_embed_settings`, `subscription_checkout_fields`, `guest_detail_proposals`.

Two tables needed a product decision rather than a mechanical "keep vs remove" call:

- **`subscriptions.user_id`** blocks deletion only while Stripe is currently charging the account, or about to — a `BEFORE DELETE` trigger on `auth.users` (`prevent_delete_user_with_active_subscription()`, mirroring how `handle_new_user_registration()` is wired to `auth.users`) raises an exception when the user has a subscription in `trialing`, `active`, `past_due`, or `incomplete`. Those are the statuses where Stripe's own lifecycle (docs.stripe.com/billing/subscriptions/overview) is currently billing or about to bill the customer; `unpaid`, `canceled`, `incomplete_expired`, and `paused` are not blocking because Stripe has already stopped (or never started) attempting to collect. Once a subscription reaches a non-blocking status, the row is kept with `user_id` set to `NULL`, like the other financial tables above. The DELETE call itself gets back a generic `"Database error deleting user"` (500) — GoTrue does not forward the trigger's message to the API response — the specific reason ("an active Stripe subscription exists…") is only visible in the Postgres/GoTrue server logs.
- **`seller_license_keys.seller_id`** is kept (`NULL`ed) rather than cascaded, so a deleted seller's buyers can keep verifying licenses issued before the deletion. A license token carries no seller claim (`src/lib/license-keys/format.ts`) — the buyer's verifier is handed the seller id once, out of band, at issuance — so nulling the live `seller_id` FK alone would silently break every already-issued license's lookup. Both `seller_license_keys` and `issued_licenses` carry a second column, `original_seller_id` (plain UUID, no foreign key, stamped once at insert by `stamp_original_seller_id()` and also set explicitly by `storeSellerKey()`/`issueLicense()`), which is what `GET /api/licenses/jwks?seller=<id>` (via `seller_license_public_keys()`) and the CRL/revocation lookup (`GET /api/licenses/revoked`, via `seller_revoked_orders()`) actually filter on — so verification and revocation keep working by the same seller id the buyer already has, regardless of what happens to the seller's account afterwards. New issuance still requires a live seller, obviously.

## Offer coupons after deletion

Deleting an account does not touch `coupons`. The newest expired, unused after-purchase coupon of an offer and address stays switched off as the record that the offer was made (`cleanup_expired_oto_coupons`), with the address in `allowed_emails`. For an erasure request the operator also removes the unused ones, with the address in lower case:

```sql
DELETE FROM public.coupons WHERE is_oto_coupon AND current_usage_count = 0 AND allowed_emails = jsonb_build_array('buyer@example.com');
```

## Guest purchases after deletion

A claimed guest purchase (`claimed_at` set) is never claimed again, so deleting an account and signing up with the same
address does not restore it; the seller grants access by hand. Unclaimed purchases are claimed as before.
