import { expect, it } from 'vitest';
import { captureCheckoutSessionTax } from '@/lib/services/tax-snapshot';
import type Stripe from 'stripe';
import samples from './managed-tax.json';

it.each([
  ['t2a','PL','stripe'], ['t2e','GB','stripe'], ['t2i','PL','stripe'], ['t3a','US','stripe'],
  ['t2j','PL','stripe'], ['t2i','BR','shop'], ['t2i',null,'review'], ['t2j','missing reason','review'],
] as const)('reads MP0 %s with buyer country %s as %s', async (key, country, liability) => {
  const { lines, amount_tax, presentment_details } = structuredClone(samples[key]);
  // MP0 reached the BR form only. Model a zero-tax purchase there and missing evidence separately.
  if (country === 'BR') lines[0].taxes[0].taxability_reason = 'not_subject_to_tax';
  if (country === 'missing reason') Reflect.deleteProperty(lines[1].taxes[0], 'taxability_reason');
  const session = { customer_details: { address: { country: country === 'missing reason' ? 'PL' : country } },
    total_details: { amount_tax }, amount_total: lines.reduce((sum, line) => sum + line.amount_total, 0), currency: 'pln', presentment_details };
  const stripe = { checkout: { sessions: { retrieve: async () => session, listLineItems: async () => ({ data: lines }) } } } as unknown as Stripe;
  const snapshot = await captureCheckoutSessionTax(stripe, 'cs_test', true);
  expect(snapshot).toMatchObject({ stripeTaxApplied: true, taxTotal: amount_tax, managed: {
    tax_liability: liability, presentment_amount: presentment_details?.presentment_amount ?? null,
    presentment_currency: presentment_details?.presentment_currency.toUpperCase() ?? null,
  } });
  if (key === 't2j') expect(snapshot.lines.map(l => [l.taxAmount, l.vatRate])).toEqual([[9350,23],[471,5]]);
  if (key === 't2i' && country === 'PL') expect(snapshot.lines[0]).toMatchObject({ taxAmount: 0, taxabilityReason: 'reverse_charge' });
});

it.each([
  ['JP', 'PL', 'stripe'], ['SG', 'PL', 'stripe'], ['JP', 'JP', 'review'], ['SG', 'SG', 'review'],
  ['JP', 'Japan', 'review'], ['JP', ' pl ', 'stripe'], ['JP', ' jp ', 'review'], ['JP', null, 'review'], ['SG', null, 'review'], ['RS', 'PL', 'review'],
])('resolves %s for a shop in %s', async (country, shop, expected) => {
  const { lines, amount_tax } = samples.t2a;
  const session = { customer_details: { address: { country } }, total_details: { amount_tax }, amount_total: 50000, currency: 'pln' };
  const stripe = { checkout: { sessions: { retrieve: async () => session, listLineItems: async () => ({ data: lines }) } } } as unknown as Stripe;
  expect((await captureCheckoutSessionTax(stripe, 'cs_test', true, async () => shop)).managed?.tax_liability).toBe(expected);
});
