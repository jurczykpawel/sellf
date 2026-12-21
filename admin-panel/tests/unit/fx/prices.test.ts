import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { expect, it } from 'vitest';
import { convertPrice, applyMargin } from '@/lib/fx/prices';
import { getTestDatabaseContainer } from '../../helpers/database-container';

it.each([
  [9999, 2299, 2499, 1999],
  [10000, 2300, 2500, 2000],
  [8740, 2009, 2150, 1680],
  [11999, 2799, 2999, 2399],
  [3000, 700, 738, 600],
  [2999, 699, 738, 599],
  [3999, 919, 999, 799],
  [1999, 459, 499, 399],
])('converts %i grosze to EUR, USD and GBP', (price, eur, usd, gbp) => {
  expect(convertPrice(price, 'PLN', 'EUR', 0.229816, true)).toBe(eur);
  expect(convertPrice(price, 'PLN', 'USD', 0.245993, true)).toBe(usd);
  expect(convertPrice(price, 'PLN', 'GBP', 0.192239, true)).toBe(gbp);
});

it('uses whole yen, caps uplift at 5% and respects both switches', () => {
  expect(convertPrice(9999, 'PLN', 'JPY', 37.5, true)).toBe(3750);
  expect(convertPrice(10000, 'PLN', 'JPY', 37.501, true)).toBe(3751);
  expect(convertPrice(100, 'JPY', 'EUR', 0.2, true)).toBe(2000);
  expect(convertPrice(10000, 'PLN', 'EUR', 0.1904762, true)).toBe(2000);
  expect(convertPrice(10000, 'PLN', 'EUR', 0.1904761, true)).toBe(1905);
  expect(convertPrice(9999, 'PLN', 'EUR', 0.229816, false, true)).toBe(2298);
  expect(convertPrice(9999, 'PLN', 'EUR', 0.229816, true, false)).toBe(2298);
  expect(convertPrice(100, 'PLN', 'EUR', 0.125, false)).toBe(13);
});

it('matches PostgreSQL mid rounding and _order_fx for 500 random quotes', () => {
  const rows = Array.from({ length: 500 }, () => {
    const raw = randomInt(1, 1e12) / 1e9;
    return {
      raw,
      ...applyMargin(raw, randomInt(1001)),
      base_currency: 'PLN',
      base_amount: 100,
      fx_source: 'ecb',
      fx_rate_at: new Date().toISOString(),
    };
  });
  const sql = `select count(*) from jsonb_array_elements('${JSON.stringify(rows)}'::jsonb) q
    where (public._order_fx(jsonb_build_object('currency','EUR','fx',q-'raw'))->>'fx_rate_mid')::numeric
    <> round((q->>'raw')::numeric,8)`;
  expect(
    execFileSync(
      'docker',
      ['exec', '-i', getTestDatabaseContainer(), 'psql', '-XAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
      { input: sql },
    )
      .toString()
      .trim(),
  ).toBe('0');
});
