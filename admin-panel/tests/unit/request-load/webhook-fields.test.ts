/** Custom webhook fields have a size. @see validateCustomPayloadFields */
import { describe, expect, it } from 'vitest';
import { validateCustomPayloadFields } from '@/lib/validations/webhook';

const check = (fields: unknown) => validateCustomPayloadFields(fields as Record<string, unknown>);
const fields = (n: number, value: unknown = 'x') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, value]));
const nested = (levels: number): unknown => (levels === 1 ? { a: 'x' } : { a: nested(levels - 1) });

describe('custom payload field limits', () => {
  it('saves ordinary fields, up to every limit', () => {
    expect(check(fields(10, '{{refund.amount}}')).valid).toBe(true);
    expect(check(fields(50)).valid).toBe(true);
    expect(check(nested(5)).valid).toBe(true);
    expect(check({ a: '{{email}}'.repeat(100) }).valid).toBe(true);
    expect(check(null).valid).toBe(true);
  });

  it.each([
    ['object', ['a']],
    ['object', 'text'],
    ['50 fields', fields(51)],
    ['16 KB', { a: 'x'.repeat(20_000) }],
    ['16 KB', { a: 'ż'.repeat(9_000) }],
    ['5 levels', nested(6)],
    ['5 levels', { a: [[[[['x']]]]] }],
    ['100', { a: '{{email}}'.repeat(101) }],
  ])('refuses fields over the limit and names it: %s', (limit, value) => {
    const result = check(value);
    expect(result.valid).toBe(false);
    expect(result.error).toContain(limit);
  });

  it('refuses very deep input without overflowing the stack', () => {
    let deep: unknown = 'x';
    for (let i = 0; i < 200_000; i++) deep = [deep];
    expect(check({ a: deep }).valid).toBe(false);
  });
});
