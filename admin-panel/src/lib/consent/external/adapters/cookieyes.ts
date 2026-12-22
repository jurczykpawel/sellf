/** CookieYes: `getCkyConsent()`; events `cookieyes_banner_load` / `cookieyes_consent_update` on document. */
import { global, guard, watch, type ConsentAdapter } from './shared';

type CkyConsent = { isUserActionCompleted?: boolean; categories?: { analytics?: boolean; advertisement?: boolean } };

export const cookieyes: ConsentAdapter = {
  detect: (w) => typeof global(w, 'getCkyConsent') === 'function',
  read: (w) => guard(() => {
    const consent = global<() => CkyConsent>(w, 'getCkyConsent')?.();
    if (!consent?.isUserActionCompleted || !consent.categories) return 'unknown';
    return { analytics: consent.categories.analytics === true, marketing: consent.categories.advertisement === true };
  }, 'unknown'),
  // Category keys stay the defaults (analytics, advertisement) even when the seller renames the labels.
  subscribe: (w, ctx, emit) => watch(w, () => cookieyes.read(w, ctx), emit, { events: ['cookieyes_banner_load', 'cookieyes_consent_update'], target: w.document }),
};
