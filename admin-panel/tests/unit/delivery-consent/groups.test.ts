import { describe, expect, it } from 'vitest';
import { consentGroups, hasConsent } from '@/lib/orders/delivery-consent';

const product = (id: string, name: string, text: string | null, extra: Record<string, unknown> = {}) => ({
  id, name, delivery_consent_required: text !== null, delivery_consent_text_pl: text ? `PL ${text}` : null,
  delivery_consent_text_en: text ? `EN ${text}` : null, ...extra,
});
const takeos = product('a', 'TakeOS', 'now');
const pack = product('b', 'Template pack', 'now');
const course = product('c', 'Course', 'other');

describe('delivery consent fields', () => {
  it('shares one field between products with the same text and keeps another text apart', () => {
    expect(consentGroups([takeos, pack, course, product('d', 'Free of it', null)], 'pl')).toEqual([
      { text: 'PL now', productIds: ['a', 'b'], productNames: ['TakeOS', 'Template pack'] },
      { text: 'PL other', productIds: ['c'], productNames: ['Course'] },
    ]);
  });

  it('asks nothing for a Managed Payments product', () => {
    expect(consentGroups([{ ...takeos, sales_mode: 'managed' }], 'en')).toEqual([]);
  });

  it('accepts only the text and the product set that were ticked', () => {
    const groups = consentGroups([takeos, pack], 'en');
    expect(hasConsent(groups, [{ text: 'EN now', productIds: ['b', 'a'] }])).toBe(true);
    expect(hasConsent(groups, [{ text: 'EN now', productIds: ['a'] }])).toBe(false);
    expect(hasConsent(groups, [{ text: 'EN older', productIds: ['a', 'b'] }])).toBe(false);
    expect(hasConsent(groups, undefined)).toBe(false);
    expect(hasConsent(groups, 'yes')).toBe(false);
    expect(hasConsent([], undefined)).toBe(true);
  });
});
