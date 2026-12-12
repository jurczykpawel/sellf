import { describe, it, expect } from 'vitest';
import { buildCustomizationPayload, isValidCustomHeader, validateCustomHeaders, validateCustomHeaderRows, PAYLOAD_TOP_LEVEL_KEYS, ALL_PAYLOAD_KEYS } from '@/lib/webhooks/customization-form';

const base = { payloadFieldsSelected: [...PAYLOAD_TOP_LEVEL_KEYS], extraFields: [], headerRows: [], deleteHeaders: false, hadHeaders: false };

describe('buildCustomizationPayload', () => {
  it('all fields checked → payload_field_selection null', () => {
    expect(buildCustomizationPayload(base).payload_field_selection).toBeNull();
  });
  it('subset → the checked keys', () => {
    expect(buildCustomizationPayload({ ...base, payloadFieldsSelected: ['order', 'customer'] }).payload_field_selection)
      .toEqual(['order', 'customer']);
  });
  it('extra fields drop empty keys; all-empty → null', () => {
    expect(buildCustomizationPayload({ ...base, extraFields: [{ key: 'brand', value: 'tsa' }, { key: '', value: 'x' }] }).custom_payload_fields)
      .toEqual({ brand: 'tsa' });
    expect(buildCustomizationPayload({ ...base, extraFields: [{ key: '', value: '' }] }).custom_payload_fields).toBeNull();
  });
  it('new header rows → map (set/replace)', () => {
    expect(buildCustomizationPayload({ ...base, headerRows: [{ key: 'Authorization', value: 'Bearer T' }] }).custom_headers)
      .toEqual({ Authorization: 'Bearer T' });
  });
  it('delete only (had headers, no new rows) → custom_headers null', () => {
    expect(buildCustomizationPayload({ ...base, hadHeaders: true, deleteHeaders: true }).custom_headers).toBeNull();
  });
  it('no header change → custom_headers omitted', () => {
    expect('custom_headers' in buildCustomizationPayload({ ...base, hadHeaders: true })).toBe(false);
  });
});

it('offers checkout order details for payload field selection', () => {
  expect(PAYLOAD_TOP_LEVEL_KEYS).toContain('orderDetails');
});

it('accepts HTTP token punctuation and authorization header values',()=>{
  expect(isValidCustomHeader("X-!#$%&'*+-.^_`|~09",'tenant')).toBe(true);
  expect(validateCustomHeaders({Authorization:'Bearer test','X-Tenant':'one'})).toBe(true);
  expect(validateCustomHeaders(null)).toBe(true);
  expect(validateCustomHeaders(['Header'])).toBe(false);
});


it.each([
  {Authorization:'one', authorization:'two'},
  Object.fromEntries(Array.from({length:21},(_,i)=>[`X-${i}`,'value'])),
  {['X'.repeat(65)]:'value'}, {'X-Tenant':'v'.repeat(2049)},
])('rejects header collections outside the write contract', headers => {
  expect(validateCustomHeaders(headers)).toBe(false);
});
it('accepts header collections exactly at the write limits', () => {
  expect(validateCustomHeaders(Object.fromEntries(Array.from({length:20},(_,i)=>[i===0?'X'.repeat(64):`X-${i}`,'v'.repeat(2048)])))).toBe(true);
});

it('rejects repeated form rows before they become a map', () => {
  expect(validateCustomHeaderRows([{key:'X-Tenant',value:'one'},{key:'X-Tenant',value:'two'}])).toBe(false);
});

it('an unchecked section leaves the other events their own data sections', () => {
  const all = buildCustomizationPayload({ ...base, payloadFieldsSelected: [...ALL_PAYLOAD_KEYS] }, ['purchase.completed', 'refund.issued']);
  expect(all.payload_field_selection).toBeNull();
  const withoutInvoice = buildCustomizationPayload({ ...base, payloadFieldsSelected: ALL_PAYLOAD_KEYS.filter(key => key !== 'invoice') }, ['purchase.completed', 'refund.issued']);
  expect(withoutInvoice.payload_field_selection).not.toContain('invoice');
  expect(withoutInvoice.payload_field_selection).toEqual(expect.arrayContaining(['payment', 'refund', 'order']));
});
