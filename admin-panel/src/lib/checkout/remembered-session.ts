/**
 * The tab's Checkout Session, kept in session storage so a checkout page that comes back does not
 * meet its own hold: after leaving during a payment (bank, 3-D Secure) it continues the session,
 * after the page closed it (reload) the session is only named as the buyer's own.
 * The server still verifies the signature. One entry per product.
 * @see src/app/[locale]/checkout/[slug]/components/PaidProductForm.tsx
 */
export const renewalSessionKey = (slug: string): string => 'renewal:' + slug;
const key = (slug: string): string => `sellf:checkout-session:${slug}`;

export interface RememberedCheckoutSession { clientSecret: string; bindingToken: string }
/** `closed`: the page asked to expire this session, so it must not be continued. */
type Entry = RememberedCheckoutSession & { userId: string | null; closed?: boolean };

// Entries the browser refused to store (storage disabled or full) live as long as the page.
const unstored = new Map<string, Entry>();

function writeEntry(slug: string, entry: Entry): void {
  try {
    window.sessionStorage.setItem(key(slug), JSON.stringify(entry));
    unstored.delete(slug);
  } catch { unstored.set(slug, entry); }
}

function readEntry(slug: string): Entry | undefined {
  const held = unstored.get(slug);
  if (held) return held;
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
  // A guest who has since signed in: their session is named as own, never continued as the account's.
  const asGuest = entry.userId === null && userId !== null;
  if (entry.userId !== userId && !asGuest) {
    forgetCheckoutSession(slug);
    return undefined;
  }
  const { clientSecret, bindingToken } = entry;
  const closed = asGuest || entry.closed;
  return { clientSecret, bindingToken, ...(closed && { closed }) };
}

/** Who started the tab's session (`null`: a guest); `undefined` without one. */
export function rememberedSessionOwner(slug: string): string | null | undefined {
  return readEntry(slug)?.userId;
}

/** The pair naming the tab's own session, also before the account is known: the server checks the owner. */
export function ownCheckoutSession(slug: string): RememberedCheckoutSession | undefined {
  const entry = readEntry(slug);
  return entry && { clientSecret: entry.clientSecret, bindingToken: entry.bindingToken };
}

export function closeRememberedCheckoutSession(slug: string): void {
  const entry = readEntry(slug);
  if (entry) writeEntry(slug, { ...entry, closed: true });
}

export function rememberCheckoutSession(slug: string, userId: string | null,
  session: { clientSecret?: string; bindingToken?: string | null }): void {
  if (!session.clientSecret?.startsWith('cs_') || !session.bindingToken) return;
  writeEntry(slug, { userId, clientSecret: session.clientSecret, bindingToken: session.bindingToken });
}

export function forgetCheckoutSession(slug: string): void {
  unstored.delete(slug);
  try { window.sessionStorage.removeItem(key(slug)); } catch { /* Storage may be disabled. */ }
}

/** One open session per product and browser: local storage is shared by the buyer's tabs. */
export const managedSessionKey = (slug: string) => `sellf:managed-session:${slug}`;
export interface ManagedSession { clientSecret: string; bindingToken: string; userId: string | null }

export function readManagedSession(slug: string, userId: string | null): ManagedSession | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(managedSessionKey(slug)) ?? 'null') as ManagedSession | null;
    // The server only checks and closes a guest's session for the signed-in buyer.
    return value && (value.userId === userId || value.userId === null) ? value : null;
  } catch { return null; }
}

/** A receipt from an older tab must leave a newer cart alone. */
export function forgetFinishedSession(slug: string, sessionId: string): void {
  const matches = (secret?: string) => secret?.split('_secret_')[0] === sessionId;
  for (const scope of [slug, renewalSessionKey(slug)]) {
    if (matches(ownCheckoutSession(scope)?.clientSecret)) forgetCheckoutSession(scope);
    try {
      const key = managedSessionKey(scope);
      if (matches(JSON.parse(window.localStorage.getItem(key) ?? 'null')?.clientSecret)) window.localStorage.removeItem(key);
    } catch { /* Storage may be disabled. */ }
  }
}
