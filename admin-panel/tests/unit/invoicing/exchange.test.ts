/** An invoice of a converted order: VAT converted to PLN at the NBP rate, the product currency request unchanged. */
import { describe, expect, it, vi } from 'vitest';
import { mapInvoice } from '@/lib/invoicing/fakturownia';
import { buildInvoiceInput, type InvoiceLine, type InvoiceTransaction } from '@/lib/invoicing/input';
import { issueInvoice, type InvoiceProvider } from '@/lib/invoicing/provider';

const tx = (currency: string, fx_rate: number | null): InvoiceTransaction => ({ order_number: 1001, status: 'completed',
  customer_email: 'jan@example.com', currency, fx_rate, created_at: '2026-12-21T10:00:00Z', updated_at: '2026-12-21T10:00:00Z',
  order_details: null, metadata: { first_name: 'Jan', last_name: 'Nowak' } });
const lines: InvoiceLine[] = [{ product_name: 'Course', quantity: 1, discounted_total: 22.99, total_price: 22.99,
  vat_rate: 23, vat_exempt: false, tax_behavior: 'inclusive', net_amount: null, tax_amount: null }];
const request = (order: InvoiceTransaction) => mapInvoice(buildInvoiceInput(order, lines, { shop_name: 'Sklep', nip: '5250001003' }, 'i:1001', '', '{product}'));
/** The whole Fakturownia request of an order in PLN, as sent before conversion existed. */
const PLAIN = { kind: 'vat', oid: 'i:1001', oid_unique: 'yes', currency: 'PLN', issue_date: '2026-12-21', sell_date: '2026-12-21',
  seller_name: 'Sklep', seller_tax_no: '5250001003', seller_street: '', buyer_name: 'Jan Nowak', buyer_tax_no: '', buyer_street: '',
  buyer_city: '', buyer_post_code: '', buyer_country: '', buyer_email: 'jan@example.com', buyer_company: false,
  status: 'paid', payment_type: 'card', paid_date: '2026-12-21',
  positions: [{ name: 'Course', quantity: 1, tax: 23, total_price_gross: 22.99 }] };

describe('invoice of a converted order', () => {
  it('asks for the VAT in PLN at the NBP rate, keeping the invoice in the charged currency', () => {
    expect(request(tx('eur', 0.2298162))).toEqual({ ...PLAIN, currency: 'EUR', exchange_currency: 'PLN', exchange_kind: 'nbp' });
  });
  it('sends an order in PLN as before, converted or not', () => {
    expect(request(tx('PLN', null))).toEqual(PLAIN);
    expect(request(tx('PLN', 4.4))).toEqual(PLAIN);
  });
  it('leaves an order in the product currency EUR without a conversion', () => {
    expect(request(tx('EUR', null))).toEqual({ ...PLAIN, currency: 'EUR' });
  });
  it('refuses with a reason when the provider cannot convert, instead of dropping the rate', async () => {
    const provider: InvoiceProvider = { id: 'other', exchangeCurrencies: [], issue: vi.fn(), findByExternalKey: vi.fn() };
    const input = buildInvoiceInput(tx('EUR', 0.2298162), lines, { shop_name: 'Sklep' }, 'i:1001', '', '{product}');
    expect(await issueInvoice(provider, input)).toEqual({ success: false,
      error: 'other cannot convert a EUR invoice to PLN; issue it manually' });
    expect(provider.issue).not.toHaveBeenCalled();
  });
});
