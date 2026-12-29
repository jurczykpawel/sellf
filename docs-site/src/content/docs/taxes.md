---
title: Taxes
description: Fixed rates, Stripe Tax and international B2B sales.
---

For products sold through Managed Payments, Stripe settles the sales tax in the countries the service covers. See [Payment mode](/payment-mode/).

## International B2B sales

Sellf stores the buyer's country and NIP / VAT number with the order. A separate
recipient does not determine tax. Order details remain available in payments and
purchase webhooks. The company country decides the rule: Poland requires a valid
NIP (checksum); other EU countries require a VAT number in that country's format
(the country prefix is added if the buyer leaves it out; Greece uses EL); outside
the EU any identifier is accepted without a format check (optional, up to 40
characters, no `<` or `>`). The order, the invoice, `purchase.completed`
(`invoice.taxIdType`, `invoice.taxIdCountry`) and the payments API carry the type
(`pl_nip`, `eu_vat`, `other`) and country. GUS lookup is offered only for Poland.

**Optional VIES check.** Set `SELLF_VIES_CHECK_ENABLED=true` to ask the EU VIES
service about EU VAT numbers when the order is placed. It never blocks the order:
after 3 seconds or on an outage the result is `unavailable`. The result is stored as
`tax_id_vies` (`valid`, `invalid`, `unavailable`) on the buyer in `order_details`.

With fixed rates the result is saved for one-time purchases of products with a
checkout profile (card payment and bank transfer). The checkout of a product without
a profile does not ask VIES and saves no `tax_id_vies`. A number the buyer types into
the tax ID field Stripe draws (embedded checkout and subscriptions, when tax ID
collection is on) does not go through Sellf's VIES check.

With **Stripe Tax**, Sellf sends the buyer's address and EU VAT number to the Stripe
Customer. Stripe calculates tax and can apply reverse charge for eligible sales
to businesses in another EU country. Domestic VAT numbers do not trigger cross-border
reverse charge. A number from an EU country other than the business address in
Stripe Tax is first checked in VIES, also without `SELLF_VIES_CHECK_ENABLED`: a
number VIES does not know is not sent to Stripe and VAT is charged; when VIES does
not answer, the number is sent as usual and the order carries
`tax_id_vies: unavailable`. Numbers saved earlier on the Stripe Customer that the
current order does not give are removed. The seller remains responsible for checking
buyer information.
See [Stripe's EU rules](https://docs.stripe.com/tax/supported-countries/european-union)
and [tax ID validation](https://docs.stripe.com/billing/customer/tax-ids).

Enable Stripe Tax and configure the business address and tax registrations in Stripe.
In Stripe's tax settings also choose the default product tax code that fits what you
sell: outside Managed Payments, Sellf does not send a code for each product, and Stripe
refuses the payment when no default is set. Then select Stripe Tax in Sellf's tax settings.
Check both a domestic and an international business purchase in test mode.
With **fixed local rates**, Sellf keeps the configured rate regardless of a foreign
VAT number. There is no automatic reverse charge in this mode, and a VIES result
does not change the rate.

When Stripe returns `reverse_charge` in the saved tax result, the Fakturownia
integration sends the NP rate and the reverse-charge annotation. Zero tax alone
does not activate that annotation. Confirm the applicable NP sale classification
in Fakturownia with your accountant, especially for KSeF; Sellf does not infer
that classification from the buyer's country.
See [Fakturownia's API](https://github.com/fakturownia/API).
