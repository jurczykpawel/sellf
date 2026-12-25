/** The form's view of the Managed Payments rules: the shared product rules plus what only other products show. */
import { managedProductProblem, type ManagedProblemCode } from '@/lib/orders/payment-mode';
import { resolveSubmitVatFields } from './submit-vat';
import type { ProductFormData } from './types';
import type { Product } from '@/types';

export function managedFormProblem(form: ProductFormData, taxMode: string | null, products: Product[] = [],
  bumpPartnerIds: string[] = []): ManagedProblemCode | null {
  const own = managedProductProblem({ ...form, ...resolveSubmitVatFields(form) }, taxMode);
  if (own) return own;
  if (form.is_bundle && products.some(p => p.event_mode && form.bundleItemIds.includes(p.id))) return 'MANAGED_EVENT_UNAVAILABLE';
  if (products.some(p => bumpPartnerIds.includes(p.id) && (p.sales_mode ?? 'direct') !== 'managed')) return 'BUMP_SALES_MODE_MISMATCH';
  return null;
}
