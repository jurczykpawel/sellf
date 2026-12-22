import type { Database } from '@/types/database';
import { exchangeFields, type ExchangeRow } from '@/lib/fx/base';

export type SalesRow = Pick<Database['public']['Tables']['payment_transactions']['Row'],
  'sales_mode' | 'tax_liability' | 'presentment_amount' | 'presentment_currency'> & ExchangeRow;

/** Only the saved order decides who issues the document. An unsettled order can still lack tax data. */
export function paymentSalesFields(row: Partial<SalesRow>) {
  const managed = row.sales_mode === 'managed';
  const tax = row.tax_liability;
  const exchange = exchangeFields(row);
  return {
    sales_mode: managed ? 'managed' : 'direct',
    document_issuer: managed ? 'link' : 'shop',
    tax_liability: managed && (tax === 'stripe' || tax === 'shop' || tax === 'review') ? tax : null,
    presentment_amount: managed ? row.presentment_amount ?? null : null,
    presentment_currency: managed ? row.presentment_currency ?? null : null,
    base_amount: exchange.baseAmount,
    base_currency: exchange.baseCurrency,
    exchange_rate: exchange.exchangeRate,
    exchange_rate_mid: exchange.exchangeRateMid,
    exchange_margin_bps: exchange.exchangeMarginBps,
    exchange_rate_source: exchange.exchangeRateSource,
    exchange_rate_at: exchange.exchangeRateAt,
  } as const;
}

export function webhookSalesFields(row: Partial<SalesRow>) {
  const fields = paymentSalesFields(row);
  return {
    salesMode: fields.sales_mode,
    documentIssuer: fields.document_issuer,
    taxLiability: fields.tax_liability,
    presentmentAmount: fields.presentment_amount,
    presentmentCurrency: fields.presentment_currency,
    ...exchangeFields(row),
  };
}

export type PaymentSalesFields = ReturnType<typeof paymentSalesFields>;
export type WebhookSalesFields = ReturnType<typeof webhookSalesFields>;
