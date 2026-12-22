import type { Database } from '@/types/database';

export type SalesRow = Pick<Database['public']['Tables']['payment_transactions']['Row'],
  'sales_mode' | 'tax_liability' | 'presentment_amount' | 'presentment_currency'>;

/** Only the saved order decides who issues the document. An unsettled order can still lack tax data. */
export function paymentSalesFields(row: Partial<SalesRow>) {
  const managed = row.sales_mode === 'managed';
  const tax = row.tax_liability;
  return {
    sales_mode: managed ? 'managed' : 'direct',
    document_issuer: managed ? 'link' : 'shop',
    tax_liability: managed && (tax === 'stripe' || tax === 'shop' || tax === 'review') ? tax : null,
    presentment_amount: managed ? row.presentment_amount ?? null : null,
    presentment_currency: managed ? row.presentment_currency ?? null : null,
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
  };
}

export type PaymentSalesFields = ReturnType<typeof paymentSalesFields>;
export type WebhookSalesFields = ReturnType<typeof webhookSalesFields>;
