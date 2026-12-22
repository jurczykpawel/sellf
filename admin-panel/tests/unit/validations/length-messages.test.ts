/**
 * A length limit message names the longest accepted value: a 100-character name passes, so a
 * 101-character one is refused with "at most 100", not "less than 100".
 */
import { describe, expect, it } from 'vitest';
import { validateCreateProduct, validateUpdateProduct } from '@/lib/validations/product';
import { validateAccessCheck } from '@/lib/validations/access';
import { maxLengthMessage } from '@/lib/validations/messages';

const base = { name: 'N', slug: 'n', price: 10, currency: 'PLN' };

describe('length limit messages', () => {
  it('names the inclusive maximum', () => {
    expect(maxLengthMessage('Name', 100)).toBe('Name must be at most 100 characters');
  });

  it('accepts the maximum and refuses one more with the maximum named', () => {
    expect(validateCreateProduct({ ...base, name: 'a'.repeat(200) }).isValid).toBe(true);
    expect(validateCreateProduct({ ...base, name: 'a'.repeat(201) }).errors).toContain(maxLengthMessage('Name', 200));
    expect(validateCreateProduct({ ...base, description: 'a'.repeat(1001) }).errors).toContain(maxLengthMessage('Description', 1000));
    expect(validateUpdateProduct({ icon: 'a'.repeat(21) }).errors).toContain(maxLengthMessage('Icon', 20));
    expect(validateAccessCheck({ productSlug: 'a'.repeat(101) }).errors).toContain(maxLengthMessage('Slug', 100));
  });
});
