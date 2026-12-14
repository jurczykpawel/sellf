/**
 * An imported order's module values and custom answers pass the checkout's own validation and come out in the
 * stored shape the panel and webhooks read (readOrderDetails), exactly as at checkout.
 * @see src/lib/imports/order-details.ts
 */
import { describe, expect, it } from 'vitest';
import { readOrderDetails } from '@/lib/checkout-modules/order-details';
import { importOrderDetails } from '@/lib/imports/order-details';

const product = {
  checkout_profile: { v: 1, modules: [
    { id: 'buyer', types: ['person', 'organization'] }, { id: 'recipient', for: ['organization'] },
    { id: 'phone', required: true }, { id: 'quantity', min: 1, max: 10, mode: 'checkout' },
    { id: 'participants', required: true, prefill_from_buyer: false },
  ] },
  custom_checkout_fields: [
    { id: 'notes', type: 'textarea', label: 'Notes', required: false, max_length: 500 },
    { id: 'diet', type: 'text', label: 'Diet', required: true, max_length: 50 },
  ],
};
const organization = { type: 'organization', company_name: 'Przykładowa Sp. z o.o.', nip: '118-169-72-28', tax_id_mode: 'tax_id', address: 'ul. Prosta 1', postal_code: '00-001', city: 'Warszawa', country: 'PL' };
const people = [{ first_name: 'Anna', last_name: 'Nowak', email: 'anna@example.com' }, { first_name: 'Jan', last_name: 'Kowal', email: 'jan@example.com' }];

describe('importOrderDetails', () => {
  it('stores buyer, recipient, phone, quantity and participants as the checkout stores them', () => {
    const result = importOrderDetails(product, {
      modules: { buyer: organization, recipient: { differs: false }, phone: '600 100 200', participants: people },
      custom_field_values: { notes: '  Faktura na firmę ' }, quantity: 2, currency: 'PLN',
    });
    expect(result).toMatchObject({ ok: true, custom_field_values: { notes: 'Faktura na firmę' } });
    if (!result.ok) return;
    const stored = readOrderDetails(result.order_details);
    expect(stored.buyer).toMatchObject({ v: 1, type: 'organization', company_name: 'Przykładowa Sp. z o.o.', nip: '1181697228', needs_invoice: true });
    expect(stored.recipient).toEqual({ v: 1, differs: false });
    expect(stored.phone).toEqual({ v: 1, value: '+48600100200' });
    expect(stored.quantity).toEqual({ v: 1, value: 2 });
    expect(stored.participants).toEqual({ v: 1, people });
  });

  it('checks only the modules the source shop collected', () => {
    expect(importOrderDetails(product, { modules: { participants: people.slice(0, 1) }, quantity: 1, currency: 'PLN' }))
      .toMatchObject({ ok: true, order_details: { participants: { v: 1, people: people.slice(0, 1) }, quantity: { v: 1, value: 1 } } });
    expect(importOrderDetails(product, { quantity: 1, currency: 'PLN' })).toEqual({ ok: true, order_details: null, custom_field_values: {} });
  });

  it('refuses values the checkout would refuse', () => {
    const invalid = (modules: unknown, quantity = 2) => importOrderDetails(product, { modules, quantity, currency: 'PLN' });
    expect(invalid({ buyer: { ...organization, nip: '1181697229' } })).toMatchObject({ ok: false, error_code: 'invalid_order_details', errors: [{ field: 'buyer.nip' }] });
    expect(invalid({ participants: people.slice(0, 1) })).toMatchObject({ ok: false, errors: [{ field: 'participants', code: 'participant_count' }] });
    expect(invalid({ quantity: 3, participants: people })).toMatchObject({ ok: false, errors: [{ field: 'quantity', code: 'quantity_mismatch' }] });
    expect(invalid({ shipping: { address: 'x' } })).toMatchObject({ ok: false, errors: [{ field: 'shipping', code: 'unknown_module' }] });
    expect(importOrderDetails({ checkout_profile: null, custom_checkout_fields: [] }, { modules: { phone: '+48600100200' }, quantity: 1, currency: 'PLN' }))
      .toMatchObject({ ok: false, errors: [{ field: 'phone', code: 'unknown_module' }] });
  });

  it('refuses answers to fields the product does not have, without demanding fields added later', () => {
    expect(importOrderDetails(product, { custom_field_values: { comment: 'x' }, quantity: 1, currency: 'PLN' }))
      .toMatchObject({ ok: false, error_code: 'invalid_custom_fields', errors: [{ field: 'comment', code: 'unknown_field' }] });
    expect(importOrderDetails(product, { custom_field_values: { notes: 'ok' }, quantity: 1, currency: 'PLN' })).toMatchObject({ ok: true });
  });
});
