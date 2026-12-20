'use client';

import { useCallback, useMemo } from 'react';
import { trackEvent } from '@/lib/tracking/client';
import type { GA4EventName, TrackingEventData, TrackingConfigFromDB } from '@/lib/tracking/types';
import { useTrackingConfig } from '@/components/providers/tracking-config-provider';
import { setExternalConsentMode } from '@/lib/consent/browser';
import { externalSettings } from '@/lib/consent/external/settings';

/**
 * React hook for tracking ecommerce events
 *
 * Uses tracking config from context automatically.
 * Optionally accepts config directly for custom use cases.
 *
 * @param configOverride - Optional config override (uses context by default)
 * @returns Object with track function
 *
 * @example
 * ```tsx
 * // Uses context automatically
 * const { track } = useTracking();
 *
 * // Track a purchase
 * await track('purchase', {
 *   transactionId: 'TXN_123',
 *   value: 99.00,
 *   currency: 'PLN',
 *   items: [{ item_id: 'prod_1', item_name: 'Course', price: 99, quantity: 1 }],
 *   userEmail: 'user@example.com'
 * });
 * ```
 */
export function useTracking(configOverride?: TrackingConfigFromDB | null) {
  const contextConfig = useTrackingConfig();
  const config = configOverride !== undefined ? configOverride : contextConfig;

  // Build tracking config from database config
  const trackingConfig = useMemo(
    () => ({
      gtmEnabled: !!config?.gtm_container_id,
      fbPixelEnabled: !!config?.facebook_pixel_id,
      fbCAPIEnabled: !!config?.fb_capi_enabled,
    }),
    [config?.gtm_container_id, config?.facebook_pixel_id, config?.fb_capi_enabled]
  );

  // "Banner from your site": page effects fire their first events before TrackingProvider starts the seller's
  // consent system, so the mode is known from the config here, not from that start.
  const externalConsent = useMemo(() => externalSettings(config) !== null, [config]);

  // Memoized track function
  const track = useCallback(
    async (eventName: GA4EventName, data: TrackingEventData, eventIdOverride?: string): Promise<void> => {
      // Don't track if no tracking is configured
      if (!trackingConfig.gtmEnabled && !trackingConfig.fbPixelEnabled && !trackingConfig.fbCAPIEnabled) {
        return;
      }

      if (externalConsent) setExternalConsentMode(true);
      return trackEvent(eventName, data, trackingConfig, eventIdOverride);
    },
    [trackingConfig, externalConsent]
  );

  return { track };
}
