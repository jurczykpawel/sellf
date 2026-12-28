import { fetch as undiciFetch } from 'undici';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasBuyerPayload } from '@/lib/webhooks/buyer-payload-storage';
import { getSsrfSafeAgent, readBoundedText } from '@/lib/security/safe-fetch';
import { validateWebhookUrlAsync } from '@/lib/validations/webhook';
import { decryptHeaderMap } from '@/lib/webhooks/custom-headers';
import { decryptWebhookSecret } from '@/lib/webhooks/signing-secret';
import type { SupabaseClient } from '@supabase/supabase-js';
import { signWebhookPayload } from './signature';
import type { AttemptResult } from './types';
import { APP_VERSION } from '@/lib/version';

const DEFAULT_TIMEOUT_MS = 5000;
const MAX_RESPONSE_BODY_CHARS = 5000;
const WEBHOOK_USER_AGENT = `Sellf-Webhooks/${APP_VERSION}`;

/**
 * Transport failures a seller can act on, as fixed sentences. They say nothing about the payload, so they
 * are also shown for events that carry buyer data; any other error text is not (see the catch below).
 */
const TRANSPORT_FAILURES: Array<{ test: RegExp; message: string }> = [
  { test: /redirect/i, message: 'The endpoint answered with a redirect (HTTP 3xx). Redirects are not followed; use the final URL.' },
  { test: /ENOTFOUND|EAI_AGAIN|getaddrinfo/i, message: 'The endpoint host name could not be resolved (DNS).' },
  { test: /ECONNREFUSED/i, message: 'The endpoint refused the connection.' },
  { test: /ECONNRESET|socket hang up|UND_ERR_SOCKET/i, message: 'The endpoint closed the connection.' },
  { test: /CERT_|ERR_TLS|SSL|UNABLE_TO_VERIFY|DEPTH_ZERO|self[- ]signed|certificate/i, message: 'The endpoint TLS certificate was not accepted.' },
  { test: /ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT/i, message: 'The endpoint did not answer in time.' },
];

function transportFailure(error: Error): string | null {
  const cause = (error as Error & { cause?: unknown }).cause as { message?: string; code?: string } | undefined;
  const text = `${error.message} ${cause?.message ?? ''} ${cause?.code ?? ''}`;
  return TRANSPORT_FAILURES.find((failure) => failure.test.test(text))?.message ?? null;
}

interface EndpointSlice {
  id: string;
  url: string;
  secret: string;
  custom_headers_encrypted?: string | null;
}

interface DispatchOptions {
  client?: SupabaseClient<any, any, any>;
  attemptCount: number;
  deliveryId?: string;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  /** Send without the endpoint's own headers (no license for payload customization). */
  omitCustomHeaders?: boolean;
}

export class WebhookDispatcher {
  static async dispatch(
    endpoint: EndpointSlice,
    event: string,
    payload: unknown,
    options: DispatchOptions,
  ): Promise<AttemptResult> {
    if (options.deliveryId) {
      const client = options.client ?? createAdminClient();
      const { data, error } = await client.rpc('webhook_delivery_target', { p_id: options.deliveryId });
      const current = data?.[0];
      if (error || !current || current.id !== endpoint.id) {
        return { ok: false, httpStatus: 409, responseBody: null, errorMessage: 'Delivery target unavailable', durationMs: 0 };
      }
      endpoint = current;
    }
    const payloadString = JSON.stringify(payload);
    const startTime = Date.now();

    try {
      let secret: string;
      try {
        secret = await decryptWebhookSecret(endpoint.secret);
      } catch {
        return {
          ok: false, httpStatus: 0, responseBody: null,
          errorMessage: 'Signing secret decryption failed', durationMs: Date.now() - startTime,
        };
      }
      const signature = signWebhookPayload(secret, payloadString);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

      try {
        // The 5 s cover the address check too: a silent name server must not hold the queue.
        const guard = await Promise.race([
          validateWebhookUrlAsync(endpoint.url),
          new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason))),
        ]);
        if (!guard.valid) {
          return {
            ok: false,
            httpStatus: 0,
            responseBody: null,
            errorMessage: `Webhook URL rejected: ${guard.error || 'failed validation'}`,
            durationMs: Date.now() - startTime,
          };
        }

        // Per-endpoint custom headers are stored encrypted; decrypt them here so
        // they apply on every attempt (first send AND retries). A decryption
        // failure must not silently drop the configured headers, so we abort the
        // attempt (the surrounding `finally` still clears the timeout).
        let customHeaders: Record<string, string> = {};
        if (endpoint.custom_headers_encrypted && !options.omitCustomHeaders) {
          try {
            customHeaders = await decryptHeaderMap(endpoint.custom_headers_encrypted);
          } catch {
            return {
              ok: false,
              httpStatus: 0,
              responseBody: null,
              errorMessage: 'Custom header decryption failed',
              durationMs: Date.now() - startTime,
            };
          }
        }

        // Security: custom headers and caller-supplied extra headers (e.g.
        // X-Sellf-Retry) are spread first, but the signature/event/content-type
        // headers are owned by the dispatcher and must never be overwritten.
        const headers: Record<string, string> = {
          ...customHeaders,
          ...(options.extraHeaders ?? {}),
          'Content-Type': 'application/json',
          'X-Sellf-Event': event,
          'X-Sellf-Signature': signature,
        };
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === 'x-sellf-delivery-id') delete headers[key];
        }
        // The library's default would name the HTTP client; a seller's own User-Agent header wins.
        if (!Object.keys(headers).some((key) => key.toLowerCase() === 'user-agent')) headers['User-Agent'] = WEBHOOK_USER_AGENT;
        if (options.deliveryId) headers['X-Sellf-Delivery-Id'] = options.deliveryId;
        if (options.attemptCount > 1) {
          headers['X-Sellf-Retry-Attempt'] = String(options.attemptCount);
        }

        const response = await undiciFetch(endpoint.url, {
          method: 'POST',
          headers,
          body: payloadString,
          signal: controller.signal,
          redirect: 'error',
          dispatcher: getSsrfSafeAgent(),
        });

        // Read only up to MAX_RESPONSE_BODY_CHARS off the wire instead of
        // buffering the full body first — a hostile/misbehaving endpoint
        // could otherwise stream an unbounded amount of data during the
        // request's timeout window before the old `.substring()` ever ran.
        const trimmed = await readBoundedText(response, MAX_RESPONSE_BODY_CHARS);

        return {
          ok: response.ok,
          httpStatus: response.status,
          responseBody: hasBuyerPayload(event, payload) ? null : trimmed,
          errorMessage: response.ok ? null : `HTTP ${response.status}`,
          durationMs: Date.now() - startTime,
        };
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (err) {
      const error = err as Error;
      if (error.name === 'AbortError') {
        return {
          ok: false,
          httpStatus: 408,
          responseBody: null,
          errorMessage: 'Request timed out (5s)',
          durationMs: Date.now() - startTime,
        };
      }
      const known = transportFailure(error);
      const cause = (error as Error & { cause?: { message?: string; code?: string } }).cause;
      if (!known) console.error('[webhooks] Delivery failed:', error.message, cause?.message ?? '');
      return {
        ok: false,
        httpStatus: 0,
        responseBody: null,
        // Any other error text may name the address or repeat the body.
        errorMessage: known ?? (hasBuyerPayload(event, payload) ? 'Delivery unavailable'
          : `The connection to the endpoint failed${cause?.code ? ` (${cause.code})` : ''}.`),
        durationMs: Date.now() - startTime,
      };
    }
  }
}
