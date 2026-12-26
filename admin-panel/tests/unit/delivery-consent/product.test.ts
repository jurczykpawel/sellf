import { describe, expect, it } from 'vitest';
import { requiresStandardCheckout } from '@/lib/checkout-modules/profile';
import { ProductCreateDTO, ProductUpdateDTO } from '@/lib/api/dto/product';
import { validateUpdateProduct } from '@/lib/validations/product';

const paid = { price: 100, delivery_consent_required: true };
const base = { name: 'P', slug: 'p', description: 'd', price: 10, currency: 'PLN' };

describe('product with the consent field', () => {
  it('needs the full checkout when it is paid and sold directly', () => {
    expect(requiresStandardCheckout(null, paid)).toBe(true);
    expect(requiresStandardCheckout(null, { price: 0, product_type: 'subscription', delivery_consent_required: true })).toBe(true);
    expect(requiresStandardCheckout(null, { ...paid, price: 0 })).toBe(false);
    expect(requiresStandardCheckout(null, { ...paid, sales_mode: 'managed' })).toBe(false);
    expect(requiresStandardCheckout(null, { price: 100 })).toBe(false);
  });

  it('keeps the setting through the API and is off by default', () => {
    const fields = { delivery_consent_required: true, delivery_consent_text_pl: 'Od razu', delivery_consent_text_en: 'Now' };
    expect(ProductCreateDTO.parse({ ...base, ...fields })).toMatchObject(fields);
    expect(ProductUpdateDTO.parse(fields)).toMatchObject(fields);
    expect(ProductCreateDTO.parse(base).delivery_consent_required).toBeUndefined();
  });

  it('wants both texts of limited length once switched on', () => {
    const errors = (extra: object) => validateUpdateProduct(extra).errors.join(' ');
    expect(errors({ delivery_consent_required: true, delivery_consent_text_pl: 'Od razu' })).toContain('delivery_consent_text_en');
    expect(errors({ delivery_consent_text_en: 'x'.repeat(1001) })).toContain('delivery_consent_text_en');
    expect(errors({ delivery_consent_required: true, delivery_consent_text_pl: 'a', delivery_consent_text_en: 'b' })).not.toContain('delivery_consent');
  });
});
