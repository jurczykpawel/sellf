---
title: Importing sales history
description: Move orders, customers and access from your previous shop into Sellf through the API, check the result and undo a wrong batch.
---

When you move to Sellf from another shop (WooCommerce, Gumroad, a spreadsheet), the history import brings over your past orders, customers and their access. Buyers keep what they bought and can sign in to Sellf with their e-mail; you see the old orders, their numbers and their revenue next to the new ones. The import runs through the [API](/api/#history-import) (or an AI agent connected over MCP, see [Connect an AI agent](/connect-ai-agent/)); there is no upload form in the panel.

## Before you start

- Create an API key with `imports:write` and `products:write` under **Settings → API keys**. Keys created before 2026.12.2 do not have the import scopes, also a full-access key: create a new one.
- Create the products first (`POST /api/v1/products`). Items refer to a product by its UUID or slug, archived products included. Subscription products cannot be imported (`subscription_not_supported`).
- If you send checkout data with an order (buyer company and tax ID, recipient, phone, participants, answers to custom fields), the main product's checkout profile must collect those fields: the import checks them the same way as the checkout does.
- Event dates are optional. Send a line's `session` only for a date that exists in the product; leave it out for past dates you do not want to set up in Sellf.

## Steps

1. **Open a batch:** `POST /api/v1/imports` with `source_system` (a short name of the previous shop, e.g. `woocommerce`) and an optional `label`. Keep the returned `id`.
2. **Send the customers for real:** `POST /api/v1/imports/{id}/items` with `customer` items, up to 100 per request. A missing account is created already confirmed, without any e-mail.
3. **Try the orders and access first:** the same endpoint with `?dry_run=true` runs every check and keeps nothing. Fix what comes back as `invalid` or `conflict`.
4. **Send the orders and access for real**, again up to 100 per request.
5. **Check the report:** `GET /api/v1/imports/{id}` (counts per kind and outcome, totals per currency, date range, `revert_blockers`) and `GET /api/v1/imports/{id}/items?outcome=invalid` or `?outcome=conflict`.
6. **Complete the batch:** `POST /api/v1/imports/{id}/complete`. The batch takes no more items and Sellf sends one [`import.completed`](/webhooks/#history-import-importcompleted) webhook.
7. **Undo a wrong batch** if needed: `POST /api/v1/imports/{id}/revert`, then import again (see [Reverting a batch](#reverting-a-batch)).

Every item answers on its own: `created`, `unchanged` (the same content was already imported, also from another batch), `conflict` (never overwritten) or `invalid` with an `error_code`. One bad item does not stop the others. Sending the same request again is safe: nothing is duplicated. An item is identified by the batch's `source_system`, its `kind` and its `ref` (the number in the previous shop).

## Example

WooCommerce order #4512, paid through Przelewy24 on 12 March 2026: the course "Excel" for 199.00 PLN with one year of access. Amounts are in minor units, so 199.00 PLN is `19900`.

```json
{ "items": [
  { "kind": "customer", "ref": "c-117", "email": "anna@example.com", "name": "Anna Nowak", "locale": "pl" },
  { "kind": "order", "ref": "4512", "email": "anna@example.com",
    "placed_at": "2026-03-12T10:15:00Z", "paid_at": "2026-03-12T10:16:40Z",
    "currency": "PLN", "total": 19900, "status": "paid", "gateway": "przelewy24",
    "lines": [ { "product": "kurs-excel", "quantity": 1, "unit_price": 19900 } ],
    "access": [ { "product": "kurs-excel", "granted_at": "2026-03-12T10:16:40Z", "expires_at": "2027-03-12T10:16:40Z" } ] }
] }
```

The answer gives the Sellf order number, e.g. `{ "kind": "order", "ref": "4512", "outcome": "created", "order_number": 1007, … }`. In the panel the order is **#1007**, marked **Import · woocommerce · przelewy24 · #4512**, dated 12 March 2026 and counted in March's revenue. Anna has access from 12 March 2026 to 12 March 2027, not a year from the day of the import.

## What an import records like a purchase

- The order with its status (`paid`, `refunded`, `partially_refunded`), amounts, refunded amount, lines (the first line is the main product, the others add-ons) and the dates from the source. Reports and the dashboard count its revenue in the month it was placed.
- Access with the dates from the source; lifetime access when `expires_at` is left out. An access that already ended is not reported again as expired.
- Checkout data (buyer, recipient, phone, participants) and custom field answers, shown in the order details as for any order.
- The invoice the previous shop issued in Fakturownia (number and link) and the payment number at the operator (`provider_payment_ref`).
- The purchase source (`attribution`), when you send it.
- An account for each e-mail that has none.
- The buyer's language from the customer `locale`: it is set on an account that has no language yet (a language the account already has stays) and saved with the buyer's imported orders, so later e-mails and webhooks (for example `refund.issued`) use it. Without a known language an order uses the shop's default language.

## What an import does not do

- It sends no e-mail to buyers and no webhook for the imported orders and access (no `purchase.completed`, `access.granted` or order events). Completing the batch sends one `import.completed`.
- It issues no invoice. The imported invoice is shown as it was; Sellf can neither issue nor correct an invoice for an imported order.
- It pays no partner commission and starts no reminders (bank transfer, participants).
- It reserves no event seats: reduce the seat limit of an upcoming event by the seats sold in the old shop yourself.
- It issues no license keys.
- Buyers cannot ask for a refund of an imported order in Sellf.

## Decisions to know about

- **Gaps in order numbers.** A dry run uses Sellf order numbers without keeping the orders, so the real run continues with higher numbers (e.g. #1007 after a trial that used #1001–#1006). Abandoned checkouts leave the same gaps; the sequence never goes back.
- **Past event dates can be left out.** A line's `session` is optional. Send it only for upcoming dates that exist in the product.
- **No accepted terms.** Imported orders have no record of terms accepted in Sellf (`terms_accepted` stays empty): the buyer accepted the old shop's terms.
- **Required fields added later.** A field you made required after the order was placed is not required from the import.
- **A dry run creates no accounts.** A new customer answers `created` with `target_id: null` and `account: "would_create"`, and the orders and access of that e-mail answer `customer_missing` until a real run creates the account. Send the customers for real first, then try the rest.
- **Earlier guest purchases in Sellf.** If an e-mail already bought in Sellf as a guest, the account the import creates claims that purchase as at any sign-up, and Sellf sends `access.granted` for it. Reverting the batch keeps such an account.
- **New purchases by imported customers.** An account created by the import that later buys something else in Sellf does not block reverting the batch; the account and its new purchase stay. A new purchase of the same product changes the imported access and does block it.

## In the panel

- Both lists name the origin as **Import · woocommerce · przelewy24 · #4512** (the gateway is left out when you did not send it): in **Payments → Transactions** under the order number, in **Orders** in the **Type** column.
- Type `4512` or `#4512` in the search box to find the order by its number in the previous shop. In **Orders**, the **Imported** type lists imported orders and the access you imported without an order; such access has no order number and its type is just **Imported**. The access that came with an imported order is shown only as that order. This also applies if the buyer later claims the product for free or you extend their access manually.
- **Refund:** money for an imported order is returned outside Sellf; Sellf only records it and never sends it through Stripe. In the panel confirm that you returned it; over the API send `bank_transfer_sent: true` to `POST /api/v1/payments/{id}/refund` (without it the answer is `400` with `details.reason = ["external_refund_not_confirmed"]`). The [`refund.issued`](/webhooks/) webhook has `refund.method: "external"`. A recorded refund ends the access that came with the order, as for any order.

## Reverting a batch

`POST /api/v1/imports/{id}/revert` removes the following data from the batch: its orders, their lines, invoices and purchase sources, its access and item results. If the import set the language on an existing account, the account keeps that language after you revert the batch. Accounts the batch created are deleted unless they signed in or hold something from outside the batch (`accounts.retained` with the reason); a deletion that fails is listed in `accounts.failed` and retried when you call revert again. Reverting sends no webhook and does not withdraw the `import.completed` already sent. Afterwards `GET /api/v1/imports/{id}` shows the report the batch had when it was reverted, with `removed` (how many orders, access entries, invoices and items were deleted).

Once something was built on the batch, revert answers `409` with `details.blockers` (also shown as `revert_blockers` in the report) and changes nothing. For example:

| Blocker | Example |
|---|---|
| `order_refunded` | You recorded a refund for an imported order. |
| `order_refund_requested` | A buyer asked for a refund of an imported order. |
| `order_invoiced` | Sellf issued an invoice for an imported order (the imported invoice does not count). |
| `order_disputed` | A payment dispute was opened for an imported order. |
| `order_changed` | An imported order was changed after the import. |
| `license_issued` | A license key was issued for an imported order or access. |
| `access_changed` | You extended or changed an imported access, or the buyer bought the same product again. |
| `account_signed_in` | An account created by the batch signed in. |

To correct a batch, revert it and import again; imported items are never edited in place.

## Limits

Up to 100 items per request and a body of at most 1 MB; the key's own rate limit applies (60 requests per minute by default). A request is one database transaction: a technical error (`500`) stores nothing from it and is safe to repeat.
