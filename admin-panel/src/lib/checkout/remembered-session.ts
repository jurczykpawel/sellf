/**
 * The tab's Checkout Session, kept in session storage so a checkout page that comes back after
 * leaving during a payment (bank, 3-D Secure) continues it instead of meeting its own hold.
 * The server still verifies the signature. One entry per product.
 * @see src/app/[locale]/checkout/[slug]/components/PaidProductForm.tsx
 */
const key = (slug: string): string => `sellf:checkout-session:${slug}`;

export interface RememberedCheckoutSession { clientSecret: string; bindingToken: string }

export function readRememberedCheckoutSession(slug: string, userId: string | null): RememberedCheckoutSession | undefined {
  try {
    const raw = window.sessionStorage.getItem(key(slug));
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<RememberedCheckoutSession & { userId: string | null }>;
    if (value.userId === userId && typeof value.clientSecret === 'string' && typeof value.bindingToken === 'string') {
      return { clientSecret: value.clientSecret, bindingToken: value.bindingToken };
    }
  } catch {
    // An unreadable entry is dropped below.
  }
  forgetCheckoutSession(slug);
  return undefined;
}

export function rememberCheckoutSession(slug: string, userId: string | null,
  session: { clientSecret?: string; bindingToken?: string | null }): void {
  if (!session.clientSecret?.startsWith('cs_') || !session.bindingToken) return;
  try {
    window.sessionStorage.setItem(key(slug), JSON.stringify({ userId, clientSecret: session.clientSecret, bindingToken: session.bindingToken }));
  } catch { /* Storage may be disabled. */ }
}

export function forgetCheckoutSession(slug: string): void {
  try { window.sessionStorage.removeItem(key(slug)); } catch { /* Storage may be disabled. */ }
}
