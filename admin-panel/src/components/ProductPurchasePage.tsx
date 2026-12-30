/** Shared product purchase view. @see app/[locale]/checkout/[slug]/page.tsx */
import { cache } from 'react';
import { createPublicClient } from '@/lib/supabase/server';
import { getEffectivePaymentMethodOrder } from '@/lib/utils/payment-method-helpers';
import { extractExpressCheckoutConfig } from '@/types/payment-config';
import { getPublicPaymentConfig } from '@/lib/actions/payment-config';
import { checkPublicFeature } from '@/lib/license/public-snapshot';
import { localizeProduct } from '@/lib/products/localized-read';
import { getShopConfig } from '@/lib/actions/shop-config';
import { getTemplate } from '@/lib/checkout-templates/registry';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import { createAdminClient } from '@/lib/supabase/admin';
import { canConvert } from '@/lib/fx/buyer';
import { readInvoiceRecipientEnabled } from '@/lib/checkout/invoice-recipient-setting';
import { computeBundleAnchor } from '@/lib/services/bundle-pricing';
import { getEffectiveUnitPrice } from '@/lib/services/omnibus';
import type { RenewalQuote } from '@/lib/access/expired';
import type { Product } from '@/types';
import type { TaxMode } from '@/lib/actions/shop-config';
import type { BundleContents } from '@/app/[locale]/checkout/[slug]/components/BundleContentsPreview';

const getBundleComponents = cache(async (bundleProductId: string) => {
  const { data: items, error } = await createPublicClient()
    .from('bundle_items').select('component_product_id').eq('bundle_product_id', bundleProductId).order('display_order');
  if (error) { console.error('[ProductPurchasePage] Bundle membership unavailable'); return []; }
  if (!items?.length) return [];
  // Public mappings authorize the offer metadata, including previously archived components.
  const { data: components, error: componentError } = await createAdminClient().from('products')
    .select('id,name,icon,price,currency,sale_price,sale_price_until,sale_quantity_limit,sale_quantity_sold,allow_custom_price,custom_price_min')
    .in('id', items.map(item => item.component_product_id));
  if (componentError) { console.error('[ProductPurchasePage] Bundle components unavailable'); return []; }
  if (items.some(item => !components?.some(row => row.id === item.component_product_id))) {
    console.error('[ProductPurchasePage] Bundle component missing'); return [];
  }
  return items.map(item => {
    const component = components!.find(row => row.id === item.component_product_id)!;
    return { ...component, icon: component.icon ?? '📦' };
  });
});

/** The page is cached for every buyer; the browser reads the currency itself only when this is true. */
async function sellsInBuyerCurrency(product: Product): Promise<boolean> {
  if (!canConvert(product)) return false;
  const db = createAdminClient();
  const { data: shop } = await db.from('shop_config').select('foreign_sales_mode').single();
  if (shop?.foreign_sales_mode !== 'convert') return false;
  return product.sales_mode !== 'managed';
}

/** Not publicly readable: that Stripe's page takes the payment, and the consent to immediate delivery the form shows. */
async function withCheckoutSettings(product: Product): Promise<Product> {
  const { data } = await createAdminClient().from('products')
    .select('sales_mode, delivery_consent_required, delivery_consent_text_pl, delivery_consent_text_en').eq('id', product.id).maybeSingle();
  if (data?.sales_mode === 'managed') return { ...product, sales_mode: 'managed' };
  if (!data?.delivery_consent_required) return product;
  const { delivery_consent_text_pl, delivery_consent_text_en } = data;
  return { ...product, delivery_consent_required: true, delivery_consent_text_pl, delivery_consent_text_en };
}

export default async function ProductPurchasePage({ product: publicProduct, locale, renewal }: { product: Product; locale: string; renewal?: RenewalQuote }) {
  const product = await localizeProduct(await withCheckoutSettings(publicProduct), locale);
  const paymentConfig = await getPublicPaymentConfig();
  const paymentMethodOrder = paymentConfig?.config_mode === 'custom'
    ? getEffectivePaymentMethodOrder(paymentConfig, product.currency)
    : undefined;
  const expressCheckoutConfig = extractExpressCheckoutConfig(paymentConfig);

  // Check Sellf license validity (controls "Powered by" branding)
  const licenseValid = await checkPublicFeature('watermark-removal');

  // Get tax mode for conditional VAT display
  const shopConfig = await getShopConfig();
  const taxMode: TaxMode = (shopConfig?.tax_mode as TaxMode) || 'local';

  // Resolve ToS consent setting server-side
  const checkoutConfig = await getCheckoutConfig();
  const collectTermsOfService = checkoutConfig.collect_terms_of_service;
  // Shop setting kept in admin-only custom_settings; read with the service role.
  const collectInvoiceRecipient = await readInvoiceRecipientEnabled(createAdminClient());

  // Resolve bundle components for the "This bundle includes:" block. Empty for
  // non-bundles, so the showcase renders unchanged.
  // Only names, icons and the computed saving reach the browser; component rows stay on the server.
  const components = product.is_bundle ? await getBundleComponents(product.id) : [];
  const bundleContents: BundleContents | undefined = components.length ? {
    components: components.map(({ id, name, icon }) => ({ id, name, icon })),
    anchor: computeBundleAnchor(getEffectiveUnitPrice(product), components, product.currency),
  } : undefined;

  // Dispatch to the registered template (default / tip-jar / future). Unknown
  // slugs fall back to default — verified by tests/unit/checkout-templates/registry.test.ts.
  const template = getTemplate(renewal ? 'default' : product.checkout_template);
  const TemplateComponent = template.Component;
  return (
    <TemplateComponent
      product={product}
      paymentMethodOrder={paymentMethodOrder}
      expressCheckoutConfig={expressCheckoutConfig}
      licenseValid={licenseValid}
      taxMode={taxMode}
      collectTermsOfService={collectTermsOfService}
      collectInvoiceRecipient={collectInvoiceRecipient}
      bundleContents={bundleContents}
      renewal={renewal}
      buyerCurrency={!renewal && await sellsInBuyerCurrency(product)}
    />
  );
}
