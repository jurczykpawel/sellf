import { z } from 'zod';

const strings = z.array(z.string());
const nullableText = z.string().nullable();
const full = z.string().describe('Full signing secret shown once on creation or rotation. Store it now.');
const masked = z.string().describe('Masked signing secret, e.g. whsec_…a1b2. Empty if unavailable.');
const target = z.looseObject({
  id: z.string(), url: z.string(), description: nullableText, is_active: z.boolean().nullable(),
});
const updated = target.extend({
  events: strings, secret: masked, product_filter_mode: z.enum(['all', 'selected']),
  product_ids: strings, created_at: z.string(), updated_at: z.string(),
});

export const webhookResponses = {
  updated,
  created: updated.extend({ secret: full }),
  rotated: z.looseObject({ id: z.string(), secret: full }),
  endpoint: updated.extend({
    custom_payload_fields: z.record(z.string(), z.unknown()).nullable(),
    payload_field_selection: strings.nullable(),
    has_custom_headers: z.boolean(), custom_header_names: strings,
  }),
  delivery: z.looseObject({
    success: z.boolean(), http_status: z.number().describe('Zero if no HTTP response was received.'), error: nullableText,
  }),
  log: z.looseObject({
    id: z.string(), endpoint_id: nullableText, endpoint: target.nullable(), event_type: z.string(),
    payload: z.record(z.string(), z.unknown()).nullable(), http_status: z.number().nullable(),
    response_body: nullableText, error_message: nullableText, duration_ms: z.number().nullable(),
    status: z.string(), attempt_count: z.number(), max_attempts: z.number(),
    next_retry_at: nullableText, failed_permanently_at: nullableText, created_at: z.string(),
    endpoint_url_changed: z.boolean(),
  }),
  events: z.array(z.looseObject({
    id: z.string(), event_type: z.string(), product_id: nullableText, created_at: z.string(),
    attempts: z.number(), last_error: nullableText, abandoned_at: z.string(),
  })),
  rescheduled: z.looseObject({ status: z.literal('rescheduled') }),
  canceled: z.looseObject({ status: z.literal('canceled') }),
  enqueued: z.looseObject({ status: z.literal('enqueued') }),
  archived: z.looseObject({ archived: z.literal(true) }),
};
