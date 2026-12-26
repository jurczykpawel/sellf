/**
 * The tab's Checkout Session, kept in session storage so a checkout page that comes back does not
 * meet its own hold: after leaving during a payment (bank, 3-D Secure) it continues the session,
 * after the page closed it (reload) the session is only named as the buyer's own.
 * The server still verifies the signature. One entry per product.
 * @see src/app/[locale]/checkout/[slug]/components/PaidProductForm.tsx
 */
const key = (slug: string): string => `sellf:checkout-session:${slug}`;

export interface RememberedCheckoutSession { clientSecret: string; bindingToken: string }
/** `closed`: the page asked to expire this session, so it must not be continued. */
type Entry = RememberedCheckoutSession & { userId: string | null; closed?: boolean };

function readEntry(slug: string): Entry | undefined {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key(slug)) ?? 'null') as Partial<Entry> | null;
    if (typeof value?.clientSecret === 'string' && typeof value.bindingToken === 'string') return value as Entry;
    if (value === null) return undefined;
  } catch {
    // An unreadable entry is dropped below.
  }
  forgetCheckoutSession(slug);
  return undefined;
}

export function readRememberedCheckoutSession(slug: string, userId: string | null):
  (RememberedCheckoutSession & { closed?: boolean }) | undefined {
  const entry = readEntry(slug);
  if (!entry) return undefined;
  if (entry.userId !== userId) {
    forgetCheckoutSession(slug);
    return undefined;
  }
  const { clientSecret, bindingToken, closed } = entry;
  return { clientSecret, bindingToken, ...(closed && { closed }) };
}

/** The pair naming the tab's own session, also before the account is known: the server checks the owner. */
export function ownCheckoutSession(slug: string): RememberedCheckoutSession | undefined {
  const entry = readEntry(slug);
  return entry && { clientSecret: entry.clientSecret, bindingToken: entry.bindingToken };
}

export function closeRememberedCheckoutSession(slug: string): void {
  const entry = readEntry(slug);
  if (!entry) return;
  try { window.sessionStorage.setItem(key(slug), JSON.stringify({ ...entry, closed: true })); } catch { /* Storage may be disabled. */ }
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
