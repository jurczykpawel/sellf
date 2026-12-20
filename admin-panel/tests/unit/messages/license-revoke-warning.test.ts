/** Warning before revoking one license of an order with more of them. */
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
const format = (locale: string, messages: unknown, count: number) =>
  createTranslator({ locale, messages: { m: find(messages)! } })('m', { count });

describe('confirmRevokeOrder', () => {
  it.each([
    [1, 'disables the other license of this order'],
    [2, 'disables the other 2 licenses of this order'],
  ])('en, %i', (count, expected) => expect(format('en', en, count)).toContain(expected));
  it.each([
    [1, '1 inną licencję'], [2, '2 inne licencje'], [4, '4 inne licencje'], [5, '5 innych licencji'], [22, '22 inne licencje'],
  ])('pl, %i', (count, expected) => expect(format('pl', pl, count)).toContain(expected));
});
