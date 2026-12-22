import { describe, it, expect } from 'vitest';
import { selectDataFields, renderTemplate, buildEndpointBody, validatePayloadFieldSelection, selectableDataKeys } from '@/lib/webhooks/payload-customization';
import recordedPurchase from '../../fixtures/business-events/card-purchase.json';

describe('selectDataFields', () => {
  const data = { email: 'a@b.com', amount: 10, secret_note: 'x' };
  it('returns all when selection is null', () => {
    expect(selectDataFields(data, null)).toEqual(data);
  });
  it('keeps only selected keys', () => {
    expect(selectDataFields(data, ['email'])).toEqual({ email: 'a@b.com' });
  });
  it('ignores unknown selected keys', () => {
    expect(selectDataFields(data, ['email', 'nope'])).toEqual({ email: 'a@b.com' });
  });
});

describe('renderTemplate', () => {
  const ctx = { email: 'a@b.com', amount: '10.00' };
  it('substitutes placeholders at string leaves', () => {
    expect(renderTemplate({ to: '{{email}}', label: 'fixed' }, ctx))
      .toEqual({ to: 'a@b.com', label: 'fixed' });
  });
  it('unknown placeholder becomes empty string', () => {
    expect(renderTemplate({ x: '{{nope}}' }, ctx)).toEqual({ x: '' });
  });
  it('a hostile value cannot inject JSON structure', () => {
    const out = renderTemplate({ to: '{{name}}' }, { name: '","admin":true' });
    expect(out).toEqual({ to: '","admin":true' });
    expect(JSON.parse(JSON.stringify(out))).toEqual({ to: '","admin":true' });
  });
});

describe('buildEndpointBody', () => {
  it('wraps selected data + merges rendered extra fields', () => {
    const base = { event: 'purchase.completed', timestamp: 't', data: { email: 'a@b.com', amount: 10 } };
    const out = buildEndpointBody(base, {
      payload_field_selection: ['email'],
      custom_payload_fields: { brand: 'tsa', to: '{{email}}' },
    }, { email: 'a@b.com' });
    expect(out).toEqual({
      event: 'purchase.completed', timestamp: 't',
      data: { email: 'a@b.com' },
      brand: 'tsa', to: 'a@b.com',
    });
  });

  it('keeps the real envelope values when a custom field collides with a core key', () => {
    const base = { event: 'purchase.completed', timestamp: 't', data: { email: 'a@b.com' } };
    const out = buildEndpointBody(base, {
      custom_payload_fields: {
        event: 'fake.event',
        timestamp: 'fake-timestamp',
        data: { replaced: true },
        brand: 'tsa',
      },
    }, {});
    expect(out).toEqual({
      event: 'purchase.completed',
      timestamp: 't',
      data: { email: 'a@b.com' },
      brand: 'tsa',
    });
  });
});

describe('validatePayloadFieldSelection', () => {
  it('accepts null and top-level data keys of the documented events', () => {
    expect(validatePayloadFieldSelection(null)).toEqual({ valid: true });
    expect(validatePayloadFieldSelection(['customer', 'order', 'payment', 'refund'])).toEqual({ valid: true });
  });
  it.each([[['customer.email']], [['order', 'nope']], [[]], ['customer'], [[1]]])('rejects %j', (selection) => {
    const result = validatePayloadFieldSelection(selection);
    expect(result.valid).toBe(false);
  });
  it('names the unsupported entries', () => {
    const result = validatePayloadFieldSelection(['customer.email', 'order']);
    expect(result.valid ? '' : result.error).toContain('customer.email');
  });
});

describe('selectableDataKeys', () => {
  it('lists the data keys of the chosen events', () => {
    expect(selectableDataKeys(['refund.issued'])).toEqual(expect.arrayContaining(['customer', 'product', 'payment', 'refund']));
    expect(selectableDataKeys(['refund.issued'])).not.toContain('order');
  });
  it('covers every key of a recorded purchase.completed payload', () => {
    expect(selectableDataKeys(['purchase.completed'])).toEqual(expect.arrayContaining(Object.keys(recordedPurchase.payload.data)));
  });
});

describe('renderTemplate with dotted paths', () => {
  it('resolves {{a.b}} from the event data when no flat placeholder has that name', () => {
    const data = { refund: { amount: 6150, currency: 'PLN' }, payment: { id: 'pay_1' }, customer: { email: 'a@b.com' } };
    expect(renderTemplate({ refunded: '{{refund.amount}} {{refund.currency}}', who: '{{customer.email}}', none: '{{refund.missing}}', obj: '{{refund}}' }, {}, data))
      .toEqual({ refunded: '6150 PLN', who: 'a@b.com', none: '', obj: '' });
  });
});
