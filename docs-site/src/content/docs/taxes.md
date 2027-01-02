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

## What buyers see with Stripe Tax

On the product page, the checkout asks Stripe to recalculate the total when
the buyer changes country, edits the company address or leaves the VAT number
field. The summary shows the tax and the Pay button shows the total, including
any tax added to a net price. The button waits for the calculation. If Stripe
returns a different amount at payment, the buyer sees the new total and must
confirm it again before being charged.

For a subscription with a free trial, the checkout shows zero due today and
checks the first payment after the trial when Stripe provides it. Otherwise
it shows the plan price. Tax on the first invoice may change that amount.

A company can buy as a guest, including from a link with an email address.
For one-time purchases, Sellf sends the billing address and eligible EU VAT
number to the checkout session. A previously saved customer address is not
required. Subscriptions keep their Stripe Customer and can collect a new address.

Stripe can apply reverse charge to eligible purchases by businesses in another
EU country. Domestic VAT numbers do not trigger cross-border reverse charge.
Sellf checks numbers from a different EU country than the business address in
Stripe Tax with VIES, even without `SELLF_VIES_CHECK_ENABLED`. If VIES rejects
the number, Stripe calculates tax without it. If VIES does not respond, Sellf
uses the answer it got for that number within the last 24 hours. Without one it
passes the number on and records `tax_id_vies: unavailable` on the one-time
order. The seller remains responsible for checking buyer information.
See [Stripe's EU rules](https://docs.stripe.com/tax/supported-countries/european-union)
and [tax ID validation](https://docs.stripe.com/billing/customer/tax-ids).

If Stripe rejects the format of a VAT number, the checkout recalculates without
it. The order keeps the number for invoicing. If the total changes at payment,
the buyer must confirm the new amount. If Stripe stops responding, the buyer
can retry with **Pay** or by changing the billing details.

### A tax warning in order details

On the product page, Sellf checks one-time purchases and the first invoice
of a new subscription. A warning means the country, VAT number or both in
the paid Stripe session differ from the details Sellf accepted for tax
calculation. If the checkout does not ask for a country (a checkout profile
with no buyer section, or with a buyer who is a person), Sellf uses the
country saved on the signed-in buyer's account as a two-letter code, such as
`DE`. It uses Poland for a guest, an account with no country, or a country
written any other way. This does not replace the invoice address.

Check the billing details, tax charged, any reverse charge and the invoice
in Stripe. The order stays paid and the buyer keeps access. The warning also
appears in [webhooks](/webhooks/) as `order.taxMismatch` for a purchase or
`invoice.taxMismatch` for the first subscription invoice. Renewals do not
repeat the check.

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
