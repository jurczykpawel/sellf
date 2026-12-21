/**
 * Unit tests for tracking destination adapters.
 *
 * Adapters are pure transport units: take a TrackingEvent + TrackingDecision,
 * build a destination-specific payload, POST it. No DB, no audit logging
 * (dispatcher's job), no consent policy (consent-mode's job).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// postJson now routes through undici's fetch + getSsrfSafeAgent (same
// transport as the webhook dispatcher) instead of global fetch, so it can
// be re-checked at connect time — mock at the module level like the
// dispatcher's own tests do.
vi.mock('undici', () => ({
  fetch: vi.fn(),
}));
vi.mock('@/lib/security/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/security/safe-fetch')>()),
  getSsrfSafeAgent: vi.fn(() => undefined),
}));
vi.mock('@/lib/security/outbound-url', () => ({
  assertSafeOutboundUrl: vi.fn().mockResolvedValue(undefined),
  UnsafeOutboundUrlError: class extends Error {},
}));

import { fetch as undiciFetch } from 'undici';
import {
  fbCapiDestination,
  gtmSsDestination,
  type TrackingEvent,
  type DestinationConfig,
} from '@/lib/tracking/destinations';
import type { TrackingDecision } from '@/lib/tracking/consent-mode';
import { FB_GRAPH_API_VERSION } from '@/lib/tracking/types';

function createEvent(overrides: Partial<TrackingEvent> = {}): TrackingEvent {
  return {
    eventName: 'Purchase',
    eventId: 'evt_test_123',
    eventTime: 1700000000,
    eventSourceUrl: 'https://example.com/p/test',
    value: 49.99,
    currency: 'PLN',
    contentIds: ['prod_1'],
    contentName: 'Test Product',
    orderId: 'order_123',
    userData: {
      emailHashed: 'a'.repeat(64),
      clientIp: '1.2.3.4',
      userAgent: 'Mozilla/5.0',
      fbc: 'fb.1.123.abc',
      fbp: 'fb.1.456.def',
    },
    ...overrides,
  };
}

function createConfig(overrides: Partial<DestinationConfig> = {}): DestinationConfig {
  return {
    facebook_pixel_id: '123456789',
    facebook_capi_token: 'capi_token_test_value',
    facebook_test_event_code: null,
    fb_capi_enabled: true,
    gtm_server_container_url: 'https://gtm.example.com',
    gtm_ss_enabled: true,
    ga4_measurement_id: 'G-TEST123456',
    ...overrides,
  };
}

function mockFetchOk(body: Record<string, unknown> = { events_received: 1 }) {
  vi.mocked(undiciFetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    body: new Response(JSON.stringify(body)).body,
  } as unknown as Awaited<ReturnType<typeof undiciFetch>>);
}

function mockFetchError(status: number, body: Record<string, unknown>) {
  vi.mocked(undiciFetch).mockResolvedValue({
    ok: false,
    status,
    json: () => Promise.resolve(body),
    body: new Response(JSON.stringify(body)).body,
  } as unknown as Awaited<ReturnType<typeof undiciFetch>>);
}

function lastFetchBody(): Record<string, unknown> {
  const call = vi.mocked(undiciFetch).mock.calls[0];
  return JSON.parse((call[1] as { body?: string })?.body as string);
}

const FULL: TrackingDecision = { action: 'send_full' };
const LDU: TrackingDecision = { action: 'send_ldu' };

describe('fbCapiDestination', () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.restoreAllMocks());

  describe('isConfigured', () => {
    it('returns true when pixel_id, capi_token, and fb_capi_enabled are all set', () => {
      expect(fbCapiDestination.isConfigured(createConfig())).toBe(true);
    });

    it('returns false when fb_capi_enabled is false', () => {
      expect(fbCapiDestination.isConfigured(createConfig({ fb_capi_enabled: false }))).toBe(false);
    });

    it('returns false when pixel_id missing', () => {
      expect(fbCapiDestination.isConfigured(createConfig({ facebook_pixel_id: null }))).toBe(false);
    });

    it('returns false when capi_token missing', () => {
      expect(fbCapiDestination.isConfigured(createConfig({ facebook_capi_token: null }))).toBe(false);
    });
  });

  describe('send', () => {
    it('POSTs to graph.facebook.com with bearer token', async () => {
      mockFetchOk();
      await fbCapiDestination.send(createEvent(), FULL, createConfig());

      const [url, options] = vi.mocked(undiciFetch).mock.calls[0];
      expect(url).toBe(
        `https://graph.facebook.com/${FB_GRAPH_API_VERSION}/123456789/events`
      );
      expect(options?.method).toBe('POST');
      expect(options?.headers).toMatchObject({
        Authorization: 'Bearer capi_token_test_value',
      });
    });

    it('includes test_event_code at top-level when configured', async () => {
      mockFetchOk();
      await fbCapiDestination.send(
        createEvent(),
        FULL,
        createConfig({ facebook_test_event_code: 'TEST123' })
      );
      expect(lastFetchBody().test_event_code).toBe('TEST123');
    });

    it('omits test_event_code when not configured', async () => {
      mockFetchOk();
      await fbCapiDestination.send(createEvent(), FULL, createConfig());
      expect(lastFetchBody().test_event_code).toBeUndefined();
    });

    it('on send_full: payload has no data_processing_options', async () => {
      mockFetchOk();
      await fbCapiDestination.send(createEvent(), FULL, createConfig());

      const event = (lastFetchBody().data as Record<string, unknown>[])[0];
      expect(event.data_processing_options).toBeUndefined();
    });

    it('on send_ldu: payload has data_processing_options=["LDU"] with country/state zeros', async () => {
      mockFetchOk();
      await fbCapiDestination.send(createEvent(), LDU, createConfig());

      const event = (lastFetchBody().data as Record<string, unknown>[])[0];
      expect(event.data_processing_options).toEqual(['LDU']);
      expect(event.data_processing_options_country).toBe(0);
      expect(event.data_processing_options_state).toBe(0);
    });

    it('on send_ldu: omits fbc/fbp cookies (LDU forbids ad cookies)', async () => {
      mockFetchOk();
      await fbCapiDestination.send(createEvent(), LDU, createConfig());

      const event = (lastFetchBody().data as Record<string, unknown>[])[0];
      const userData = event.user_data as Record<string, unknown>;
      expect(userData.fbc).toBeUndefined();
      expect(userData.fbp).toBeUndefined();
    });

    it('on send_full: includes fbc/fbp when present on event', async () => {
      mockFetchOk();
      await fbCapiDestination.send(createEvent(), FULL, createConfig());

      const event = (lastFetchBody().data as Record<string, unknown>[])[0];
      const userData = event.user_data as Record<string, unknown>;
      expect(userData.fbc).toBe('fb.1.123.abc');
      expect(userData.fbp).toBe('fb.1.456.def');
    });

    it('returns failure on HTTP 401 with parsed error message', async () => {
      mockFetchError(401, { error: { message: 'Invalid OAuth access token' } });
      const result = await fbCapiDestination.send(createEvent(), FULL, createConfig());

      expect(result).toEqual({
        destination: 'fb_capi',
        success: false,
        httpStatus: 401,
        error: 'Invalid OAuth access token',
      });
    });

    it('returns failure on network error', async () => {
      vi.mocked(undiciFetch).mockRejectedValue(new Error('Network down'));
      const result = await fbCapiDestination.send(createEvent(), FULL, createConfig());

      expect(result.destination).toBe('fb_capi');
      expect(result.success).toBe(false);
      expect(result.error).toBe('Network down');
    });
  });
});

describe('gtmSsDestination', () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.restoreAllMocks());

  function sentRequest() {
    const [url, init] = vi.mocked(undiciFetch).mock.calls[0];
    const parsed = new URL(url as string);
    const opts = init as { method: string; body?: unknown; headers: Record<string, string> };
    return { parsed, params: parsed.searchParams, opts };
  }

  describe('isConfigured', () => {
    it('returns true when gtm_ss_enabled, container_url and GA4 id are set', () => {
      expect(gtmSsDestination.isConfigured(createConfig())).toBe(true);
    });

    it('returns false when gtm_ss_enabled is false', () => {
      expect(gtmSsDestination.isConfigured(createConfig({ gtm_ss_enabled: false }))).toBe(false);
    });

    it('returns false when container_url missing', () => {
      expect(
        gtmSsDestination.isConfigured(createConfig({ gtm_server_container_url: null }))
      ).toBe(false);
    });

    it('returns false when the GA4 measurement id is missing', () => {
      expect(gtmSsDestination.isConfigured(createConfig({ ga4_measurement_id: null }))).toBe(false);
    });
  });

  describe('send (GA4 gtag request the standard GA4 client claims)', () => {
    it('POSTs to {containerUrl}/g/collect without a body', async () => {
      mockFetchOk({});
      await gtmSsDestination.send(createEvent(), FULL, createConfig());

      const { parsed, opts } = sentRequest();
      expect(parsed.origin + parsed.pathname).toBe('https://gtm.example.com/g/collect');
      expect(opts.method).toBe('POST');
      expect(opts.body).toBeUndefined();
    });

    it('strips trailing slash from container URL', async () => {
      mockFetchOk({});
      await gtmSsDestination.send(
        createEvent(),
        FULL,
        createConfig({ gtm_server_container_url: 'https://gtm.example.com/' })
      );

      const { parsed } = sentRequest();
      expect(parsed.origin + parsed.pathname).toBe('https://gtm.example.com/g/collect');
    });

    it('on send_full: purchase with the browser dedup id, shop GA4 id, full consent and buyer data', async () => {
      mockFetchOk({});
      await gtmSsDestination.send(createEvent({ items: [{ item_id: 'prod_1', item_name: 'Test Product', price: 49.99, quantity: 1 }] }), FULL, createConfig());

      const { params, opts } = sentRequest();
      expect(params.get('v')).toBe('2');
      expect(params.get('tid')).toBe('G-TEST123456');
      expect(params.get('en')).toBe('purchase');
      expect(params.get('cid')).toBe('sellf.evt_test_123');
      expect(params.get('ep.meta_event_id')).toBe('evt_test_123');
      expect(params.get('ep.transaction_id')).toBe('order_123');
      expect(params.get('epn.value')).toBe('49.99');
      expect(params.get('cu')).toBe('PLN');
      expect(params.get('gcs')).toBe('G111');
      expect(params.get('ep.user_data.email_address')).toBe('a'.repeat(64));
      expect(params.get('_uip')).toBe('1.2.3.4');
      expect(params.get('pr1')).toBe('idprod_1~nmTest Product~pr49.99~qt1');
      expect(opts.headers['User-Agent']).toBe('Mozilla/5.0');
      expect(opts.headers.Cookie).toBe('_fbp=fb.1.456.def; _fbc=fb.1.123.abc');
    });

    it('sends the event source URL as dl (Meta requires it for website events)', async () => {
      mockFetchOk({});
      await gtmSsDestination.send(createEvent(), FULL, createConfig());
      expect(sentRequest().params.get('dl')).toBe('https://example.com/p/test');
    });

    it('encodes spaces as %20 and doubles ~ in item names and ids so pr1 survives', async () => {
      mockFetchOk({});
      await gtmSsDestination.send(
        createEvent({ items: [{ item_id: 'a~b', item_name: 'Mój kurs ~ A', price: 10, quantity: 2 }] }), FULL, createConfig());
      const [url] = vi.mocked(undiciFetch).mock.calls[0];
      expect(url as string).not.toContain('+');
      expect(sentRequest().params.get('pr1')).toBe('ida~~b~nmMój kurs ~~ A~pr10~qt2');
    });

    it('without buyer IP and user agent (webhook purchase): no _uip and an empty User-Agent, never the server\'s', async () => {
      mockFetchOk({});
      await gtmSsDestination.send(createEvent({ userData: { emailHashed: 'a'.repeat(64) } }), FULL, createConfig());
      const { params, opts } = sentRequest();
      expect(params.has('_uip')).toBe(false);
      expect(opts.headers['User-Agent']).toBe('');
    });

    it('maps other Meta events to their GA4 names', async () => {
      mockFetchOk({});
      await gtmSsDestination.send(createEvent({ eventName: 'Lead' }), FULL, createConfig());
      expect(sentRequest().params.get('en')).toBe('generate_lead');
    });

    it('on send_ldu: ads consent denied, same dedup id, no personal data, cookies or headers', async () => {
      mockFetchOk({});
      await gtmSsDestination.send(createEvent(), LDU, createConfig());

      const { params, opts } = sentRequest();
      expect(params.get('gcs')).toBe('G101');
      expect(params.get('ep.meta_event_id')).toBe('evt_test_123');
      expect(params.get('en')).toBe('purchase');
      expect(params.has('ep.user_data.email_address')).toBe(false);
      expect(params.has('_uip')).toBe(false);
      expect(opts.headers.Cookie).toBeUndefined();
      expect(opts.headers['User-Agent']).toBe('');
      expect(JSON.stringify([...params.entries()])).not.toContain('1.2.3.4');
    });

    it('returns failure on HTTP 500', async () => {
      mockFetchError(500, { error: 'internal' });
      const result = await gtmSsDestination.send(createEvent(), FULL, createConfig());

      expect(result.destination).toBe('gtm_ss');
      expect(result.success).toBe(false);
      expect(result.httpStatus).toBe(500);
    });

    it('fails without a request when the GA4 id is missing', async () => {
      const result = await gtmSsDestination.send(createEvent(), FULL, createConfig({ ga4_measurement_id: null }));
      expect(result.success).toBe(false);
      expect(undiciFetch).not.toHaveBeenCalled();
    });
  });
});
