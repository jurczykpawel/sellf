/** TrackStack (visitor-prefs): vanilla-cookieconsent cookie named in the site config; Sellf serves the script itself. */
import { categoriesFromCookieConsentValue, readCookie } from '@/lib/consent/categories';
import { guard, watch, type ConsentAdapter } from './shared';

export const trackstack: ConsentAdapter = {
  detect: (_w, ctx) => ctx.trackstack === true,
  read: (w, ctx) => guard(() => categoriesFromCookieConsentValue(readCookie(w.document.cookie, ctx.cookieName ?? 'cc_cookie')), null) ?? 'unknown',
  // The first decision on a page arrives as dataLayer `cookieconsent_change` and as the cookie; a withdrawal reloads the page.
  subscribe: (w, ctx, emit) => watch(w, () => trackstack.read(w, ctx), emit, { intervalMs: 500 }),
  openPreferences: (w) => guard(() => {
    const link = w.document.createElement('a');
    link.setAttribute('data-cc', 'show-preferences');
    link.style.display = 'none';
    w.document.body.appendChild(link);
    link.click();
    link.remove();
    return true;
  }, false),
};
