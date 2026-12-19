/** Cookiebot: `Cookiebot.consent.statistics/.marketing` once `hasResponse`; events on window. */
import { global, guard, watch, type ConsentAdapter } from './shared';

type Cookiebot = { hasResponse?: boolean; consent?: { statistics?: boolean; marketing?: boolean }; renew?: () => void };

export const cookiebot: ConsentAdapter = {
  detect: (w) => typeof global<Cookiebot>(w, 'Cookiebot') === 'object',
  read: (w) => guard(() => {
    const cb = global<Cookiebot>(w, 'Cookiebot');
    if (!cb?.hasResponse || !cb.consent) return 'unknown';
    return { analytics: cb.consent.statistics === true, marketing: cb.consent.marketing === true };
  }, 'unknown'),
  // CookiebotOnConsentReady also fires for a stored decision; when Sellf starts later `hasResponse` is already true.
  subscribe: (w, _ctx, emit) => watch(w, () => cookiebot.read(w, _ctx), emit, { events: ['CookiebotOnConsentReady', 'CookiebotOnAccept', 'CookiebotOnDecline'] }),
  openPreferences: (w) => guard(() => {
    const cb = global<Cookiebot>(w, 'Cookiebot');
    if (typeof cb?.renew !== 'function') return false;
    cb.renew();
    return true;
  }, false),
};
