import { ApiValidationError } from '@/lib/api';
import { managedProductProblem, paymentModeError, salesMode, type PaymentModeProduct } from '@/lib/orders/payment-mode';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';

/** Refuses on save what the buyer would be refused at payment. */
export async function assertManagedProductSellable(row: PaymentModeProduct): Promise<void> {
  if (salesMode(row) !== 'managed') return;
  const code = managedProductProblem(row, (await getCheckoutConfig()).tax_mode);
  if (code) throw new ApiValidationError('Validation failed', { sales_mode: [paymentModeError(code, 'en').error] });
}
