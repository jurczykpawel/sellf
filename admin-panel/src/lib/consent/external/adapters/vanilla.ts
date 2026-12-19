/** vanilla-cookieconsent v3 on the seller's site: `{categories: [...]}` cookie (default `cc_cookie`), events `cc:onConsent` / `cc:onChange`. */
import { categoriesFromCookieConsentValue, readCookie } from '@/lib/consent/categories';
import { global, guard, watch, type ConsentAdapter } from './shared';

type CookieConsentApi = { showPreferences?: () => void };
const cookieName = (ctx: { mapping: { cookie?: string } }) => ctx.mapping.cookie ?? 'cc_cookie';

export const vanilla: ConsentAdapter = {
  detect: (w, ctx) => Boolean(global(w, 'CookieConsent')) || readCookie(w.document.cookie, cookieName(ctx)) !== undefined,
  read: (w, ctx) => guard(() => categoriesFromCookieConsentValue(readCookie(w.document.cookie, cookieName(ctx))), null) ?? 'unknown',
  subscribe: (w, ctx, emit) => watch(w, () => vanilla.read(w, ctx), emit, { events: ['cc:onConsent', 'cc:onChange'], intervalMs: 1000 }),
  openPreferences: (w) => guard(() => {
    const api = global<CookieConsentApi>(w, 'CookieConsent');
    if (typeof api?.showPreferences !== 'function') return false;
    api.showPreferences();
    return true;
  }, false),
};
