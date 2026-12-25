import ProductPurchaseView from '@/app/[locale]/checkout/[slug]/components/ProductPurchaseView';
import type { CheckoutTemplateProps } from './types';

export default function OtoCheckoutTemplate(props: CheckoutTemplateProps) {
  return (
    <ProductPurchaseView
      {...props}
      layoutMode="standalone"
    />
  );
}
