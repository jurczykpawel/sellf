/**
 * A guest's typed address, kept in the tab's session storage (never the URL, never shared) so a
 * refresh of the checkout page does not ask for it again. One entry per product.
 * @see src/app/[locale]/checkout/[slug]/components/PaidProductForm.tsx
 */
import { isValidEmailFormat } from '@/lib/validations/email-format';

const key = (slug: string): string => `sellf:checkout-email:${slug}`;

export function readRememberedCheckoutEmail(slug: string): string | undefined {
  try {
    const value = window.sessionStorage.getItem(key(slug))?.trim();
    return value && isValidEmailFormat(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function rememberCheckoutEmail(slug: string, email: string | undefined): void {
  const value = email?.trim();
  if (!value || !isValidEmailFormat(value)) return;
  try { window.sessionStorage.setItem(key(slug), value); } catch { /* Storage may be disabled. */ }
}

export function forgetCheckoutEmail(slug: string): void {
  try { window.sessionStorage.removeItem(key(slug)); } catch { /* Storage may be disabled. */ }
}
