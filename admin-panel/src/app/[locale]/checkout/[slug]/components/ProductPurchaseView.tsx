'use client';

import { usesFreeProductForm } from '@/lib/checkout-modules/profile';
import WaitlistForm from '@/components/WaitlistForm';
import OtoDeclineButton from '@/components/checkout-templates/OtoDeclineButton';
import FloatingToolbar from '@/components/FloatingToolbar';
import { DemoResetCountdown } from '@/components/DemoCheckoutNotice';
import SellfBranding from '@/components/SellfBranding';
import SkipToContent from '@/components/ui/SkipToContent';
import type { Product } from '@/types';
import type { ExpressCheckoutConfig } from '@/types/payment-config';
import type { TaxMode } from '@/lib/actions/shop-config';
import type { BundleContents } from './BundleContentsPreview';
import type { RenewalQuote } from '@/lib/access/expired';
import RenewalCheckout from './RenewalCheckout';
import FreeProductForm from './FreeProductForm';
import PaidProductForm from './PaidProductForm';

export interface ProductPurchaseViewProps {
  renewal?: RenewalQuote;
  product: Product;
  paymentMethodOrder?: string[];
  expressCheckoutConfig?: ExpressCheckoutConfig;
  licenseValid?: boolean;
  taxMode?: TaxMode;
  collectTermsOfService: boolean;
  collectInvoiceRecipient?: boolean;
  bundleContents?: BundleContents;
  layoutMode?: 'standalone' | 'embedded';
  buyerCurrency?: boolean;
}

type UnavailableReason = 'not_started' | 'expired' | 'inactive' | null;

function getProductUnavailableReason(product: Product): UnavailableReason {
  const now = new Date();

  // Check temporal availability first
  if (product.available_from) {
    const availableFrom = new Date(product.available_from);
    if (now < availableFrom) {
      return 'not_started';
    }
  }

  if (product.available_until) {
    const availableUntil = new Date(product.available_until);
    if (now > availableUntil) {
      return 'expired';
    }
  }

  // Check is_active flag
  if (!product.is_active) {
    return 'inactive';
  }

  return null; // Product is available
}

export default function ProductPurchaseView(props: ProductPurchaseViewProps) {
  const { renewal, product, paymentMethodOrder, expressCheckoutConfig, licenseValid, taxMode, collectTermsOfService, collectInvoiceRecipient = false, bundleContents, layoutMode = 'standalone', buyerCurrency } = props;
  const unavailableReason = getProductUnavailableReason(product);

  // Show waitlist form if product is unavailable AND waitlist is enabled
  const showWaitlist = unavailableReason !== null && product.enable_waitlist;

  return (
    <div className="pt-20 sm:pt-0">
      <SkipToContent />
      {/* Unified Floating Toolbar */}
      <FloatingToolbar position="top-right" />
      <DemoResetCountdown />

      <main id="main-content" tabIndex={-1}>
      {renewal ? <RenewalCheckout {...props} renewal={renewal} /> : showWaitlist ? (
        <>
          <WaitlistForm product={product} unavailableReason={unavailableReason} />
          <OtoDeclineButton />
        </>
      ) : usesFreeProductForm(product) ? (
        <FreeProductForm product={product} collectTermsOfService={collectTermsOfService} bundleContents={bundleContents} />
      ) : (
        <PaidProductForm product={product} paymentMethodOrder={paymentMethodOrder} expressCheckoutConfig={expressCheckoutConfig} taxMode={taxMode} layoutMode={layoutMode} collectTermsOfService={collectTermsOfService} collectInvoiceRecipient={collectInvoiceRecipient} bundleContents={bundleContents} buyerCurrency={buyerCurrency} />
      )}

      </main>
      {/* Sellf branding — hidden when a valid license is active. In embedded
          mode the host template (e.g. tip-jar) takes responsibility for branding. */}
      {!licenseValid && layoutMode === 'standalone' && <SellfBranding />}
    </div>
  );
}
