# n8n Integration Workflows

Ready-made n8n workflows built on Sellf's signed webhooks and REST API.

Each workflow ships in two languages - the logic is byte-identical, only the sticky-note text differs:

- `*.json` - English sticky notes
- `*-PL.json` - polskie sticky notes (node names and code stay English either way)

Import whichever file matches your preference (n8n → Workflows → Import from File).

> Every Sellf webhook delivery is HMAC-signed (`X-Sellf-Signature`, Stripe-style `t=...,v1=...`)
> and every webhook workflow here verifies the signature before trusting the payload. The Code
> node doing that needs `NODE_FUNCTION_ALLOW_BUILTIN=crypto` in your n8n environment.

| Workflow | Files | What it does |
|---|---|---|
| **Webhook starter** | `sellf-webhooks-handler` | Verify + route every event type to its own lane - the base to build on |
| **Sales log** | `sellf-purchase-google-sheets` | Every sale becomes a Google Sheets row |
| **Waitlist → Listmonk** | `sellf-waitlist-collection` | Pre-launch signups land on a double opt-in Listmonk list with product attributes |
| **Lead nurture** | `sellf-lead-nurture` | Free-product leads join Listmonk, then get a follow-up email after 3 days |
| **Daily sales report** | `sellf-daily-sales-report` | Revenue per currency, orders, users and top products on Telegram every morning; revenue is summed from the 50 best-selling products of the day |
| **Refund alerts** | `sellf-refund-alert` | Pending refund requests ping Telegram every 15 minutes |
| **Webhook monitor** | `sellf-failed-webhooks-monitor` | Alert on deliveries that failed: each one is reported once on Telegram, you replay it in the panel |
| **Purchase → iFirma** | `sellf-purchase-ifirma` | B2B purchases become paid iFirma VAT invoices (HMAC-SHA1 request auth) |
| **Purchase → Fakturownia** | `sellf-purchase-fakturownia` | B2B purchases become paid Fakturownia VAT invoices |
| **Purchase → wFirma** | `sellf-purchase-wfirma` | B2B purchases become paid wFirma invoices (gross→net conversion) |
| **Invoice + thank-you** | `sellf-purchase-invoice-delivery` | B2B gets the invoice first, everyone gets your thank-you email |
| **Win-back** | `sellf-access-expired-winback` | Expired access → friendly note → personal coupon two days later |
| **Purchase → KSeF** | `sellf-ksef` | B2B purchases become KSeF e-invoices (mirror - see [KSeF section](#ksef-polish-e-invoicing)) |

### Shared setup

1. **Sellf webhook endpoint** (webhook-triggered workflows): Sellf admin → **Settings → Webhooks** →
   Add endpoint with the workflow's Production URL → copy the signing secret into `Configuration (EDIT ME)`.
   A request is refused (401) until the real secret is there.
   Use the endpoint's **Send test** button to prove the pipeline end to end.
2. **API keys** live in n8n **Header Auth** credentials, selected on the HTTP nodes named in each
   workflow's note. Credentials are not part of a workflow export.

   | Service | Header name | Header value |
   |---|---|---|
   | Sellf (Admin → **Settings → API keys**) | `Authorization` | `Bearer <API key>` |
   | wFirma | `Authorization` | `Bearer <API token>` |
   | Fakturownia | `Authorization` | `Bearer <API token>` |
   | Listmonk | `Authorization` | `token <api user>:<api token>` |

3. Fill in the rest of `Configuration (EDIT ME)` per the workflow's yellow overview note.

The webhook secret (and the iFirma key) stay in `Configuration (EDIT ME)`, because a Code node reads them.
An export holds them, so **remove them before you share it**. The webhook workflows therefore save only
failed runs, and the data of a failed run holds these secrets too.

### Repeated deliveries and Retry

Each webhook workflow runs a delivery once: `Skip Repeated Deliveries` keeps the signed delivery id of
earlier runs (up to 10,000). Sending the same delivery again from Sellf (retry or replay) is answered
with 200 and does nothing. When a step in n8n fails, open the failed run in n8n and click **Retry**:
it continues from the node that failed, with the data that run already had. A credential you fixed in
the meantime is used.

- **Refused invoice request** (wrong token, rejected data, service down): the sending node fails, and
  Retry sends the same invoice again. The thank-you email is not sent a second time. When the data itself
  is wrong (e.g. the buyer's tax id), issue the invoice in your accounting service.
- **Accepted request without an invoice** (2xx with no invoice number; iFirma answers a rejection this
  way): the run ends in `Log Error` or `Fail Rejected Invoice`, and you issue the invoice by hand. For
  refused requests set an n8n Error Workflow, because they do not reach `Log Error`.
- **Listmonk refused the address** (any status other than 2xx and 409): the run fails and names the
  address. Add it in Listmonk; Retry does not send it again.
- **Waitlist stopped on a single opt-in list.** Retry reuses the list settings read by that run. Change
  the list, then add the address in Listmonk.

### Updating a workflow you imported earlier

Import the new file again; an imported workflow does not change by itself. Then:

- create the Header Auth credentials above and select them on the HTTP nodes,
- paste the webhook secret again and point the Sellf endpoint at the new Production URL,
- deactivate the old workflow, so that one event is not handled twice,
- win-back: the coupon now works for the buyer's address only, once, for `couponValidDays` days (14 by default),
- waitlist: the list must be double opt-in; to use a single opt-in list on purpose, set `allowSingleOptIn: true`.

`Skip Repeated Deliveries` uses Remove Duplicates version 2, which needs **n8n 1.64.0 or newer**.

### KSeF (Polish e-invoicing)

`sellf-ksef.json` / `sellf-ksef-PL.json` turn Sellf purchases into KSeF e-invoices via
[KSeF Gateway](https://github.com/jurczykpawel/ksef-gateway). These two files are a **read-only
mirror** - the source of truth is `examples/n8n/` in that repo, where they are maintained and
tested. The [mirror sync workflow](../.github/workflows/sync-ksef-example.yml)
prepares a patch when upstream differs. Maintainers can download the patch from
the run summary, review it and open a pull request.


#### KSeF setup and operating limits

1. Import one language version and configure the gateway URL and seller details in
   **Configuration (EDIT ME)**. Subscribe the Sellf webhook endpoint to
   `purchase.completed` and keep the default event payload (no custom field mapping).
2. In **Send to KSeF Gateway**, select an n8n **Header Auth** credential with header
   `X-Api-Key` and your gateway API key. Credentials are not included in the export.
3. Set `SELLF_WEBHOOK_SECRET` in the execution environment, or replace the
   `webhookSecret` placeholder in Configuration. Environment takes precedence.
   The Configuration fallback is visible in workflow exports and node output;
   never share an export containing a real secret. Self-hosted environment access
   requires `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`; the Code runtime also needs
   `NODE_FUNCTION_ALLOW_BUILTIN=crypto`. Preserve Raw Body and binary data settings.
4. Run on a dedicated single execution instance with production concurrency **1**
   (for example `N8N_CONCURRENCY_PRODUCTION_LIMIT=1` in regular mode). Do not use
   these static-data reservations as a lock across queue workers or instances.
   Check that execution-data saving remains disabled after import.

This is a single-product B2B example for Stripe checkout purchases carrying
`order.sessionId`, one VAT rate and a two-decimal currency such as PLN or EUR.
Bank-transfer orders without a Stripe session, baskets with bumps, mixed tax rates,
other currency minor units, refunds and credit notes require adapting the mapping
before use. Foreign B2C/OSS is outside scope. `invoice.nip` supplies the business
identifier; the buyer country selects NIP, EU VAT ID or foreign tax ID. Configure
`defaultVatRate`, `euB2bVatRate` and `exportVatRate` for your sales; classification
alone does not establish VAT registration or eligibility. Amounts come from
`order.amount` and, when present, `order.netTotal`, in minor units.

The workflow now responds **after processing**, rather than acknowledging first.
Sellf's default outbound request timeout is **5 seconds**; gateway startup, invoice
processing or Wait nodes can exceed it, so Sellf may record a failed delivery and
retry while n8n continues. HTTP 200 means a handled outcome: inspect `success`,
`skipped`, `duplicate`, `status` and `ksefNumber`; monitor handled failures separately.
An error workflow alone does not alert on a handled `success: false` result.

Deduplication retains at most 1,000 order keys in workflow static data. Only completed
production executions persist that state; manual runs, crashes or cancellation after
sending can lose a reservation. Old `sent` entries can be evicted, allowing old orders
to be sent again. Before resending an interrupted, `uncertain` or `not_accepted`
order, reconcile its full invoice identifier in KSeF and preserve the existing state.
For unattended operation across failures, add a durable external reservation/job
store and reconciliation before enabling retries.

The health loop probes at most nine times. Invoice POST has a 120-second timeout
and at most two additional attempts: HTTP 429 with a valid Retry-After up to 300
seconds, or empty/HTML 503 responses. The latter assumes your proxy rejects the
request **before forwarding it**; disable that branch if this is not guaranteed.
Gateway JSON errors and transport timeouts remain uncertain and are not retried.
See the [upstream operating guide](https://github.com/jurczykpawel/ksef-gateway/blob/main/examples/n8n/README.md#commercial-workflow-safety-sellf-and-woocommerce)
for reconciliation and deployment details.
