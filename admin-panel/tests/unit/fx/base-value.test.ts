/** The base value of a part of a converted order, and the exchange fields the API reports. */
import { describe, expect, it } from 'vitest';
import { baseShare, exchangeFields } from '@/lib/fx/base';
import { paymentSalesFields } from '@/lib/payments/sales-fields';

describe('base value of a refunded part', () => {
  it.each([[10004, 2299, [700, 1599]], [10000, 4080, [1, 1, 4078]], [12305, 2828, [943, 943, 942]]])(
    'partial refunds of %i add up to the whole without a grosz of difference', (base, total, parts) => {
      let refunded = 0;
      const shares = parts.map(part => baseShare(base, total, refunded += part) - baseShare(base, total, refunded - part));
      expect(shares.reduce((a, b) => a + b, 0)).toBe(base);
    });
});

describe('exchange fields', () => {
  const row = { base_currency: 'PLN', base_amount: 10004, fx_rate: 0.2298162, fx_rate_mid: 0.22531, fx_margin_bps: 200,
    fx_source: 'ecb', fx_rate_at: '2026-12-18T15:00:00+00:00' };
  it('names the saved values', () => {
    expect(exchangeFields(row)).toEqual({ baseAmount: 10004, baseCurrency: 'PLN', exchangeRate: '0.2298162',
      exchangeRateMid: '0.22531', exchangeMarginBps: 200, exchangeRateSource: 'ecb', exchangeRateAt: '2026-12-18T15:00:00.000Z' });
    expect(paymentSalesFields(row)).toMatchObject({ base_amount: 10004, base_currency: 'PLN', exchange_rate: '0.2298162',
      exchange_rate_mid: '0.22531', exchange_margin_bps: 200, exchange_rate_source: 'ecb', exchange_rate_at: '2026-12-18T15:00:00.000Z' });
  });
  it('is empty without a conversion', () => {
    expect(Object.values(exchangeFields({}))).toEqual([null, null, null, null, null, null, null]);
  });
});
