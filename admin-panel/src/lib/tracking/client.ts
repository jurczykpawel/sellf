/**
 * Client-side tracking utilities for GTM and Facebook
 */

import type {
  GA4EventName,
  FBEventName,
  TrackingEventData,
  TrackingConfig,
  FBCAPIRequestPayload,
} from './types';
import { currentConsentCategories, isExternalConsentMode } from '@/lib/consent/browser';
import { settleExternalConsent } from '@/lib/consent/external';
import { trackedUrl } from './tracked-url';
import { isTrackingStarted, trackingStarted } from './consent-ready';

// Event name mapping: GA4 -> Facebook
const GA4_TO_FB: Partial<Record<GA4EventName, FBEventName>> = {
  view_item: 'ViewContent',
  begin_checkout: 'InitiateCheckout',
  add_payment_info: 'AddPaymentInfo',
  purchase: 'Purchase',
  generate_lead: 'Lead',
};

/** Marketing consent (Meta Pixel): the marketing category of the Sellf banner or of the seller's consent system. */
export function hasFacebookConsent(): boolean {
  return currentConsentCategories().marketing;
}

/** Analytics consent (Google Tag Manager): the analytics category, in both consent modes. */
export function hasGTMConsent(): boolean {
  return currentConsentCategories().analytics;
}

/**
 * Generate a unique event ID for deduplication between Pixel and CAPI
 */
export function generateEventId(): string {
  // Use crypto.randomUUID() if available (modern browsers + Node 19+)
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback for older environments
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Push event to GTM dataLayer
 */
function pushToDataLayer(
  eventName: GA4EventName,
  data: TrackingEventData,
  eventId: string
): void {
  if (typeof window === 'undefined' || !window.dataLayer) return;

  // Clear previous ecommerce data to prevent data leakage
  window.dataLayer.push({ ecommerce: null });

  // Push the event
  window.dataLayer.push({
    event: eventName,
    ecommerce: {
      transaction_id: data.transactionId,
      value: data.value,
      currency: data.currency,
      items: data.items,
    },
    event_id: eventId,
  });
}

/**
 * Track Facebook Pixel event (client-side)
 */
function trackFBPixel(
  eventName: FBEventName,
  data: TrackingEventData,
  eventId: string
): void {
  if (typeof window === 'undefined' || typeof window.fbq !== 'function') return;

  window.fbq(
    'track',
    eventName,
    {
      content_ids: data.items.map((i) => i.item_id),
      content_type: 'product',
      value: data.value,
      currency: data.currency,
    },
    { eventID: eventId }
  );
}

/**
 * Send event to Facebook CAPI (server-side)
 *
 * Always sends the request - the server decides whether to forward to Facebook
 * based on consent status and the configured conversion_tracking_mode.
 */
async function sendToCAPI(
  eventName: FBEventName,
  data: TrackingEventData,
  eventId: string,
  hasConsent: boolean
): Promise<void> {
  if (typeof window === 'undefined') return;

  const payload: FBCAPIRequestPayload = {
    event_name: eventName,
    event_id: eventId,
    event_source_url: trackedUrl(window.location.href),
    value: data.value,
    currency: data.currency,
    content_ids: data.items.map((i) => i.item_id),
    content_name: data.items[0]?.item_name,
    order_id: data.transactionId,
    user_email: data.userEmail,
    has_consent: hasConsent,
  };

  try {
    const response = await fetch('/api/tracking/fb-capi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    // An unread body keeps the request open in the browser.
    await response.text();
  } catch (error) {
    // Silently fail - tracking should not break the app
    console.error('[Tracking] FB CAPI error:', error);
  }
}

/**
 * Main tracking function - sends event to all configured destinations
 *
 * Respects user consent for client-side tracking (GTM, Pixel).
 * Server-side CAPI is always called - the server decides whether to forward
 * based on consent and the configured conversion_tracking_mode.
 *
 * @param eventName - GA4 event name (e.g., 'purchase', 'begin_checkout')
 * @param data - Event data (value, currency, items, etc.)
 * @param config - Tracking configuration (which trackers are enabled)
 * @returns Promise that resolves when all tracking calls are complete
 */
export async function trackEvent(
  eventName: GA4EventName,
  data: TrackingEventData,
  config: TrackingConfig,
  eventIdOverride?: string
): Promise<void> {
  // Use provided event ID (for dedup with server-side) or generate a new one
  const eventId = eventIdOverride || generateEventId();

  // Get Facebook event name equivalent
  const fbEventName = GA4_TO_FB[eventName];

  // The seller's consent system loads after the page and answers later than a first-party cookie would:
  // wait (3 s from the start of reading at most) instead of treating "not answered yet" as a refusal.
  if (isExternalConsentMode()) await settleExternalConsent();

  // Check consent status for each service
  const gtmConsent = hasGTMConsent();
  const fbConsent = hasFacebookConsent();

  // 1 and 2. GTM dataLayer and Meta Pixel, only with the consent given at the time of the event. A page can
  // report before tracking has started (full load): the event then waits, and is not awaited, so no page hangs.
  const inBrowser = () => {
    if (config.gtmEnabled && gtmConsent) pushToDataLayer(eventName, data, eventId);
    if (config.fbPixelEnabled && fbConsent && fbEventName) trackFBPixel(fbEventName, data, eventId);
  };
  if (isTrackingStarted()) inBrowser();
  else void trackingStarted.then(inBrowser);

  // 3. Send to Facebook CAPI (server-side)
  // Always send request - server decides based on consent + config
  // This allows server-side conversions without consent when configured
  if (config.fbCAPIEnabled && fbEventName) {
    await sendToCAPI(fbEventName, data, eventId, fbConsent);
  }
}
