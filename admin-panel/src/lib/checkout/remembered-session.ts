/**
 * The tab's Checkout Session, kept in session storage so a checkout page that comes back does not
 * meet its own hold: after leaving during a payment (bank, 3-D Secure) it continues the session,
 * after the page closed it (reload) the session is only named as the buyer's own.
 * The server still verifies the signature. One entry per product and buyer.
 * @see src/app/[locale]/checkout/[slug]/components/PaidProductForm.tsx
 */
export const renewalSessionKey = (slug: string): string => 'renewal:' + slug;
const key = (slug: string): string => `sellf:checkout-session:${slug}`;

export interface RememberedCheckoutSession { clientSecret: string; bindingToken: string }
/** `closed`: the page asked to expire this session, so it must not be continued. */
type Entry = RememberedCheckoutSession & { userId: string | null; closed?: boolean };

// Keep a copy even after a successful write: storage can disappear while a payment is in progress.
const page = new Map<string, Entry[]>();

function save(slug: string, entries: Entry[]): void {
  page.set(slug, entries);
  try {
    if (entries.length) window.sessionStorage.setItem(key(slug), JSON.stringify(entries));
    else {
      window.sessionStorage.removeItem(key(slug));
      page.delete(slug);
    }
  } catch { /* The page still has its copy. */ }
}

function read(slug: string): Entry[] {
  const held = page.get(slug);
  if (held) return held;
  let raw: string | null;
  try { raw = window.sessionStorage.getItem(key(slug)); } catch { return []; }
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    // Tabs opened before the change have a single entry.
    const entries = (Array.isArray(value) ? value : [value]).filter(item =>
      typeof item?.clientSecret === 'string' && typeof item.bindingToken === 'string'
      && (item.userId === null || typeof item.userId === 'string'));
    if (entries.length) {
      page.set(slug, entries);
      return entries;
    }
  } catch { /* Unreadable entry. */ }
  save(slug, []);
  return [];
}

export function readRememberedCheckoutSession(slug: string, userId: string | null):
  (RememberedCheckoutSession & { closed?: boolean }) | undefined {
  const entries = read(slug);
  const entry = entries.find(item => item.userId === userId) ?? entries.find(item => item.userId === null);
  if (!entry) return undefined;
  const { clientSecret, bindingToken } = entry;
  const closed = entry.userId !== userId || entry.closed;
  return { clientSecret, bindingToken, ...(closed && { closed }) };
}

/** Coupon and transfer requests carry only the pair. */
export function ownCheckoutSession(slug: string, userId: string | null): RememberedCheckoutSession | undefined {
  const entry = readRememberedCheckoutSession(slug, userId);
  return entry && { clientSecret: entry.clientSecret, bindingToken: entry.bindingToken };
}

export function closeRememberedCheckoutSession(slug: string, clientSecret: string): void {
  const entries = read(slug);
  const entry = entries.find(item => item.clientSecret === clientSecret);
  if (entry) {
    entry.closed = true;
    save(slug, entries);
  }
}

export function rememberCheckoutSession(slug: string, userId: string | null,
  session: { clientSecret?: string; bindingToken?: string | null }): void {
  if (!session.clientSecret?.startsWith('cs_') || !session.bindingToken) return;
  const entry = { userId, clientSecret: session.clientSecret, bindingToken: session.bindingToken };
  save(slug, [...read(slug).filter(item => item.userId !== userId), entry]);
}

export function forgetCheckoutSession(slug: string, userId: string | null): void {
  save(slug, read(slug).filter(item => item.userId !== userId));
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
    const entries = read(scope);
    const remaining = entries.filter(entry => !matches(entry.clientSecret));
    if (remaining.length !== entries.length) save(scope, remaining);
    try {
      const key = managedSessionKey(scope);
      if (matches(JSON.parse(window.localStorage.getItem(key) ?? 'null')?.clientSecret)) window.localStorage.removeItem(key);
    } catch { /* Storage may be disabled. */ }
  }
}
