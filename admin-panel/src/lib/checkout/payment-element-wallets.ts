import type { ExpressCheckoutConfig } from '@/types/payment-config';

/**
 * Wallet options of the Payment Element. Stripe: "If you do not want to show a given wallet as a
 * payment option, you can set its property in `wallets` to `never`." Link is hidden when the shop
 * setting `enable_link` is false.
 */
export function paymentElementWallets(config?: ExpressCheckoutConfig) {
  return {
    applePay: config?.applePay !== false ? 'auto' : 'never',
    googlePay: config?.googlePay !== false ? 'auto' : 'never',
    link: config?.link !== false ? 'auto' : 'never',
  } as const;
}
