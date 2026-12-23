/**
 * Central tracking dispatcher.
 *
 * One place where:
 *   1. consent-mode decides what happens with this event
 *   2. configured destinations fan out in parallel
 *   3. every outcome (success, fail, skip) lands in tracking_logs (audit)
 *
 * Callers (Stripe webhook, client proxy) own zero policy. They build a
 * TrackingEvent + read the active config + pass the consent state they know,
 * and the dispatcher does the rest.
 *
 * @see lib/tracking/destinations.ts — TrackingDestination adapters
 * @see lib/tracking/consent-mode.ts — resolveTrackingDecision policy
 */

import { resolveTrackingDecision, type ConversionTrackingMode } from './consent-mode';
import {
  ALL_DESTINATIONS,
  fbCapiDestination,
  gtmSsDestination,
  type DestinationConfig,
  type DestinationResult,
  type TrackingDestination,
  type TrackingEvent,
} from './destinations';
import { logTrackingEvent } from './server';
import { trackedUrl } from './tracked-url';

export interface DispatchContext {
  mode: ConversionTrackingMode;
  hasConsent: boolean;
  /** Where the dispatch was invoked from — used for audit log filtering. */
  source: 'server' | 'client_proxy';
  /** Plaintext email for audit row only. Destinations always receive the hashed form via event.userData. */
  customerEmailForAudit?: string;
}

export interface DispatchResult {
  anySuccess: boolean;
  results: DestinationResult[];
  skipped?: { reason: string };
}

/**
 * For tests/callers that want to inject custom destinations (e.g. add a
 * TikTok adapter without modifying the global list). Production paths use
 * ALL_DESTINATIONS via the default argument.
 */
export interface DispatchDeps {
  destinations?: readonly TrackingDestination[];
}

async function timed(fn: () => Promise<DestinationResult>) {
  const start = Date.now();
  const result = await fn();
  return { result, durationMs: Date.now() - start };
}

function commonAuditFields(event: TrackingEvent, ctx: DispatchContext) {
  return {
    eventName: event.eventName,
    eventId: event.eventId,
    source: ctx.source,
    orderId: event.orderId,
    productId: event.contentIds[0],
    customerEmail: ctx.customerEmailForAudit,
    value: event.value,
    currency: event.currency,
    eventSourceUrl: event.eventSourceUrl,
  };
}

const META_COOKIE = /^fb\.\d\.\d+\.[A-Za-z0-9_.-]{1,500}$/;
const metaCookie = (value: string | undefined) => (value && META_COOKIE.test(value) ? value : undefined);

export async function dispatchTrackingEvent(
  input: TrackingEvent,
  config: DestinationConfig,
  ctx: DispatchContext,
  deps: DispatchDeps = {}
): Promise<DispatchResult> {
  // One place for every caller: destinations and the log get the address without buyer data, and only
  // Meta cookies in Meta's own format leave (they are joined into the GTM server's Cookie header).
  const { fbp, fbc } = input.userData;
  const event = {
    ...input,
    eventSourceUrl: trackedUrl(input.eventSourceUrl),
    userData: { ...input.userData, fbp: metaCookie(fbp), fbc: metaCookie(fbc) },
  };
  const all = deps.destinations ?? ALL_DESTINATIONS;
  const destinations = all.filter((d) => d.isConfigured(config));

  // GTM Server-Side is switched on but cannot be addressed without the shop's GA4 id:
  // say so in the log instead of silently dropping the event.
  const missingGa4 =
    !!(config.gtm_ss_enabled && config.gtm_server_container_url) && !config.ga4_measurement_id &&
    all.some((d) => d.name === 'gtm_ss');
  if (missingGa4) {
    await logTrackingEvent({
      ...commonAuditFields(event, ctx),
      status: 'skipped',
      destination: 'gtm_ss',
      skipReason: 'gtm_ss_missing_ga4_measurement_id',
    });
  }

  if (destinations.length === 0 && missingGa4) {
    return { anySuccess: false, results: [], skipped: { reason: 'gtm_ss_missing_ga4_measurement_id' } };
  }

  if (destinations.length === 0) {
    await logTrackingEvent({
      ...commonAuditFields(event, ctx),
      status: 'skipped',
      skipReason: 'no_destination_configured',
    });
    return { anySuccess: false, results: [], skipped: { reason: 'no_destination_configured' } };
  }

  const decision = resolveTrackingDecision({
    mode: ctx.mode,
    hasConsent: ctx.hasConsent,
    eventName: event.eventName,
  });

  if (decision.action === 'skip') {
    await logTrackingEvent({
      ...commonAuditFields(event, ctx),
      status: 'skipped',
      skipReason: decision.reason,
    });
    return { anySuccess: false, results: [], skipped: { reason: decision.reason } };
  }

  const sends = destinations.map((dest) => timed(() => dest.send(event, decision, config)));
  const settled = await Promise.all(sends);

  const results: DestinationResult[] = [];
  for (const { result, durationMs } of settled) {
    results.push(result);
    await logTrackingEvent({
      ...commonAuditFields(event, ctx),
      status: result.success ? 'success' : 'failed',
      destination: result.destination,
      httpStatus: result.httpStatus,
      eventsReceived: result.eventsReceived,
      errorMessage: result.error,
      durationMs,
    });
  }

  return { anySuccess: results.some((r) => r.success), results };
}

export { fbCapiDestination, gtmSsDestination };
