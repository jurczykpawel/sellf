import en from '@/messages/en.json';
import { ApiValidationError } from '@/lib/api';
import { managedProductProblem, paymentModeError, salesMode, type PaymentModeProduct } from '@/lib/orders/payment-mode';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';

/** Refuses on save what the buyer would be refused at payment. */
export async function assertManagedProductSellable(row: PaymentModeProduct): Promise<void> {
  if (salesMode(row) !== 'managed') return;
  const code = managedProductProblem(row, (await getCheckoutConfig()).tax_mode);
  if (code) throw new ApiValidationError('Validation failed', { sales_mode: [paymentModeError(code, 'en').error] });
}

/** The text of a refused product write (check constraint); the two payment-mode ones say what to do. */
export function productConstraintMessage(message: string): string {
  if (message.includes('managed_payments_disabled')) return en.paymentMode.blocked.MANAGED_PAYMENTS_DISABLED;
  if (message.includes('products_managed_tax_code')) return 'Managed Payments needs a Stripe tax code on this product.';
  return `Database constraint violation: ${message}`;
}
