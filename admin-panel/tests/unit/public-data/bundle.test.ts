/** A bundle page sends the browser only what it shows. */
import { expect, it, vi } from 'vitest';
import type { Product } from '@/types';

const components = [
  { id: 'a', name: 'A', icon: null, price: 80, currency: 'PLN', sale_price: null, sale_price_until: null, sale_quantity_limit: 10, sale_quantity_sold: 7, allow_custom_price: false, custom_price_min: 3 },
  { id: 'b', name: 'B', icon: '📘', price: 60, currency: 'PLN', sale_price: 55, sale_price_until: '2000-01-01T00:00:00Z', sale_quantity_limit: null, sale_quantity_sold: 0, allow_custom_price: false, custom_price_min: null },
];
vi.mock('@/lib/supabase/server', () => ({ createPublicClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: components.map(c => ({ component_product_id: c.id })), error: null }) }) }) }) }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ in: async () => ({ data: components, error: null }), single: async () => ({ data: null, error: null }), eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }) }));
vi.mock('@/lib/actions/payment-config', () => ({ getPublicPaymentConfig: async () => null }));
vi.mock('@/types/payment-config', () => ({ extractExpressCheckoutConfig: () => undefined }));
vi.mock('@/lib/license/public-snapshot', () => ({ checkPublicFeature: async () => true }));
vi.mock('@/lib/actions/shop-config', () => ({ getShopConfig: async () => null }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({ collect_terms_of_service: false }) }));
vi.mock('@/lib/checkout/invoice-recipient-setting', () => ({ readInvoiceRecipientEnabled: async () => false }));
vi.mock('@/lib/checkout-templates/registry', () => ({ getTemplate: () => ({ Component: () => null }) }));
import ProductPurchasePage from '@/components/ProductPurchasePage';

it('passes names and icons with the sum and saving computed on the server', async () => {
  const view = await ProductPurchasePage({ product: { id: 'bundle', is_bundle: true, price: 99, currency: 'PLN' } as Product });
  expect(view.props.bundleContents).toEqual({
    components: [{ id: 'a', name: 'A', icon: '📦' }, { id: 'b', name: 'B', icon: '📘' }],
    anchor: { componentsSum: 140, savings: 41, savingsPct: 29, mode: 'savings' },
  });
});
