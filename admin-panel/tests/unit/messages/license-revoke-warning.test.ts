/** Warning before revoking one license of an order with more of them: names the products that go with it. */
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';

import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const find = (node: unknown): string | undefined => {
  if (!node || typeof node !== 'object') return;
  const record = node as Record<string, unknown>;
  if (typeof record.confirmRevokeOrder === 'string') return record.confirmRevokeOrder;
  return Object.values(record).map(find).find(Boolean);
};
const format = (locale: string, messages: unknown, count: number, products: string) =>
  createTranslator({ locale, messages: { m: find(messages)! } })('m', { count, products });

describe('confirmRevokeOrder', () => {
  it('en lists the products and says all of them are turned off', () => {
    const text = format('en', en, 3, 'A, B, C');
    expect(text).toContain('part of an order with 3 products: A, B, C');
    expect(text).toContain('turns off all of them');
  });
  it('pl lists the products and says all of them are turned off', () => {
    const text = format('pl', pl, 3, 'A, B, C');
    expect(text).toContain('częścią zamówienia z 3 produktami: A, B, C');
    expect(text).toContain('cofnięcie wyłączy wszystkie');
  });
});
