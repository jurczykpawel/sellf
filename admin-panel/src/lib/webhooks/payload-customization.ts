/**
 * Pure (no IO) helpers that shape a webhook body per endpoint:
 * field selection over the standard `data` object, and extra top-level fields
 * with {{placeholder}} substitution. Substitution happens only at JSON string
 * leaves, so a field value can never break out of its position.
 */

import { WEBHOOK_MOCK_PAYLOADS } from '@/lib/webhooks/mock-payloads';

export type PlaceholderContext = Record<string, string>;

export interface PayloadCustomization {
  payload_field_selection?: string[] | null;
  custom_payload_fields?: Record<string, unknown> | null;
}

/**
 * Top-level keys of the outbound envelope (see `buildEndpointBody`). A seller-defined
 * custom field sharing one of these names must never be able to replace the real
 * value — `buildEndpointBody` drops colliding custom fields, and
 * `validateCustomPayloadFields` (lib/validations/webhook.ts) rejects them at save time.
 */
export const RESERVED_ENVELOPE_KEYS = ['id', 'event', 'timestamp', 'data'] as const;

/**
 * Top-level `data` keys an endpoint can select: the keys of the given events' sample payloads
 * (mock-payloads.ts documents every event), or of all events when none are given.
 */
export function selectableDataKeys(events?: readonly string[]): string[] {
  const payloads = events ? events.map((event) => WEBHOOK_MOCK_PAYLOADS[event]).filter(Boolean) : Object.values(WEBHOOK_MOCK_PAYLOADS);
  return [...new Set(payloads.flatMap((payload) => Object.keys(payload)))];
}

/** A field selection names top-level `data` keys of the events; null keeps the whole `data`. */
export function validatePayloadFieldSelection(selection: unknown): { valid: true } | { valid: false; error: string } {
  if (selection == null) return { valid: true };
  if (!Array.isArray(selection) || selection.length === 0) {
    return { valid: false, error: 'payload_field_selection must be null or a non-empty array of top-level data keys' };
  }
  const allowed = new Set(selectableDataKeys());
  const unsupported = selection.filter((key) => typeof key !== 'string' || !allowed.has(key));
  if (unsupported.length > 0) {
    return { valid: false, error: `Unsupported payload field(s): ${unsupported.map(String).join(', ')}. Use top-level data keys such as customer, product, order, payment or refund.` };
  }
  return { valid: true };
}

/** Keep only whitelisted keys of `data`; null selection = identity. */
export function selectDataFields(
  data: Record<string, unknown>,
  selection: string[] | null | undefined,
): Record<string, unknown> {
  if (!selection) return data;
  const allowed = new Set(selection);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (allowed.has(k)) out[k] = v;
  }
  return out;
}

/** Text or number at a dotted path of the event data (`refund.amount`); '' for anything else. */
function dataPathValue(data: unknown, path: string): string {
  let value: unknown = data;
  for (const segment of path.split('.')) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, segment)) return '';
    value = (value as Record<string, unknown>)[segment];
  }
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

/**
 * Resolve {{key}} tokens in string leaves: a named placeholder from ctx, otherwise a dotted path
 * into the event data (`{{refund.amount}}`); unknown -> ''. Recurses objects/arrays.
 */
export function renderTemplate(fields: unknown, ctx: PlaceholderContext, data?: unknown): unknown {
  if (typeof fields === 'string') {
    return fields.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, key: string) => ctx[key] ?? (key.includes('.') ? dataPathValue(data, key) : ''));
  }
  if (Array.isArray(fields)) return fields.map((f) => renderTemplate(f, ctx, data));
  if (fields && typeof fields === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields as Record<string, unknown>)) {
      out[k] = renderTemplate(v, ctx, data);
    }
    return out;
  }
  return fields;
}

/** Field names whose text is encrypted at rest and hidden in the delivery log. */
export const PROTECTED_BUYER_KEYS = ['token', 'licenseKey', 'participantsUrl', 'payUrl', 'event_online_url', 'viewUrl', 'hostedInvoiceUrl', 'invoicePdfUrl'];

/** Body paths of extra fields whose template reaches for a protected value (`{{order.payUrl}}`). */
export function protectedFieldPaths(fields: unknown, path: string[] = []): string[][] {
  if (typeof fields === 'string') {
    const reaches = [...fields.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].some((match) => PROTECTED_BUYER_KEYS.includes(match[1].split('.').at(-1)!));
    return reaches ? [path] : [];
  }
  return fields && typeof fields === 'object'
    ? Object.entries(fields).flatMap(([key, value]) => protectedFieldPaths(value, [...path, key])) : [];
}

/** Compose the per-endpoint body: envelope with selected data + rendered extra fields. */
export function buildEndpointBody(
  baseEnvelope: { event: string; timestamp: string; data: Record<string, unknown> },
  customization: PayloadCustomization,
  ctx: PlaceholderContext,
): Record<string, unknown> {
  const data = selectDataFields(baseEnvelope.data, customization.payload_field_selection);
  const rendered = customization.custom_payload_fields
    ? (renderTemplate(customization.custom_payload_fields, ctx, baseEnvelope.data) as Record<string, unknown>)
    : {};
  // Reserved keys are also rejected at save time (validateCustomPayloadFields);
  // here the real envelope value always wins, so a
  // field saved before that check existed (or written directly in the DB) can never
  // silently replace the event type, timestamp, or data object.
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rendered)) {
    if ((RESERVED_ENVELOPE_KEYS as readonly string[]).includes(key)) continue;
    extra[key] = value;
  }
  return { event: baseEnvelope.event, timestamp: baseEnvelope.timestamp, data, ...extra };
}
