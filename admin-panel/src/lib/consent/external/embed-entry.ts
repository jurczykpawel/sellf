/**
 * Entry of the bundle `public/embed/v1/consent-adapters.js` that the embed checkout loader loads on the
 * seller's page: the same adapters as the storefront, reading the seller's own banner.
 * Rebuild with `bun run consent:bundle`.
 *
 * @see docs/agents/features/consent-providers.md
 */
import { consentFromCategories } from '@/lib/consent/categories';
import { readExternalConsent, settleExternalConsent, startExternalConsent } from './index';
import type { ExternalConsentSettings } from './settings';

(window as unknown as { SellfConsent: unknown }).SellfConsent = {
  start: (settings: ExternalConsentSettings) => startExternalConsent(settings),
  settle: (ms?: number) => settleExternalConsent(ms).then(consentFromCategories),
  read: () => consentFromCategories(readExternalConsent()),
};
