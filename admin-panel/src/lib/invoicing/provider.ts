/** Provider-neutral invoice contract. @see ./service.ts */
import type { TaxIdType } from '@/lib/validation/tax-id';
export interface InvoiceParty {
  name: string; nip?: string; street?: string; city?: string; postalCode?: string;
  country?: string; email?: string; company?: boolean;
  /** pl_nip | eu_vat | other — derived from the company country. @see ../validation/tax-id.ts */
  taxIdType?: TaxIdType;
}
export interface InvoiceInput {
  externalKey: string; currency: string; exchangeCurrency?: 'PLN'; issuedAt: string; paidAt?: string; dueAt?: string;
  /** How a paid order was settled; `card` is any gateway, `transfer` a bank transfer. */
  paymentMethod?: 'card' | 'transfer';
  seller: InvoiceParty; buyer: InvoiceParty; recipient?: InvoiceParty; exemption?: string; reverseCharge?: boolean;
  lines: { name: string; quantity: number; total: number; tax: number | 'zw' | 'np'; net: boolean }[];
}
export interface IssueResult {
  success: boolean; code?: 'linkDocument'; paid?: boolean; id?: string; number?: string; viewUrl?: string; error?: string;
}
export interface InvoiceProvider {
  id: string;
  /** Currencies it can convert the VAT of a foreign currency invoice into (at the NBP rate). */
  exchangeCurrencies: readonly string[];
  issue(input: InvoiceInput): Promise<IssueResult>;
  findByExternalKey(key: string): Promise<IssueResult | null>;
  markPaid?(ref: string, date: string): Promise<IssueResult>;
  downloadUrl?(ref: string): string;
}

/** An invoice that needs a conversion is never issued without it. */
export async function issueInvoice(provider: InvoiceProvider, input: InvoiceInput): Promise<IssueResult> {
  if (input.exchangeCurrency && !provider.exchangeCurrencies.includes(input.exchangeCurrency)) {
    return { success: false, error: `${provider.id} cannot convert a ${input.currency} invoice to ${input.exchangeCurrency}; issue it manually` };
  }
  return provider.issue(input);
}
