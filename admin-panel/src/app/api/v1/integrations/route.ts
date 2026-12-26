/**
 * Integrations API v1
 *
 * GET /api/v1/integrations   - Read the tracking/consent config (no secrets).
 * PATCH /api/v1/integrations - Update it.
 */

import { NextRequest } from 'next/server';
import {
  API_SCOPES,
  FULL_ACCESS_SCOPES,
  apiError,
  authenticate,
  handleApiError,
  handleCorsPreFlight,
  hasAllScopes,
  jsonResponse,
  parseJsonBody,
  successResponse,
} from '@/lib/api';
import { createPlatformClient } from '@/lib/supabase/admin';
import { redactCapiToken } from '@/lib/integrations/capi-token';
import { saveIntegrationsConfig } from '@/lib/integrations/save-config';
import type { IntegrationsInput } from '@/lib/validations/integrations';

const ALLOWED_FIELDS = [
  'gtm_container_id',
  'gtm_server_container_url',
  'gtm_ss_enabled',
  'ga4_measurement_id',
  'google_ads_conversion_id',
  'google_ads_conversion_label',
  'facebook_pixel_id',
  'facebook_capi_token',
  'facebook_test_event_code',
  'fb_capi_enabled',
  'conversion_tracking_mode',
  'umami_website_id',
  'umami_script_url',
  'cookie_consent_enabled',
  'consent_logging_enabled',
  'consent_provider',
  'external_consent',
] as const satisfies ReadonlyArray<keyof IntegrationsInput>;

const BOOLEAN_FIELDS = new Set<keyof IntegrationsInput>([
  'gtm_ss_enabled',
  'fb_capi_enabled',
  'cookie_consent_enabled',
  'consent_logging_enabled',
]);

/** Fields that choose which code runs on shop pages or where purchase data goes: panel session or full-access key only. */
const FULL_ACCESS_FIELDS = [
  'umami_script_url', 'umami_website_id', 'gtm_container_id', 'gtm_server_container_url', 'external_consent',
  'facebook_pixel_id', 'ga4_measurement_id', 'google_ads_conversion_id',
] as const satisfies ReadonlyArray<AllowedField>;

const allowedFieldSet = new Set<string>(ALLOWED_FIELDS);

type AllowedField = typeof ALLOWED_FIELDS[number];
type UpdatePayload = Partial<Record<AllowedField, unknown>>;

const READABLE_FIELDS = ALLOWED_FIELDS.filter((field) => field !== 'facebook_capi_token');

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

export async function GET(request: NextRequest) {
  try {
    await authenticate(request, [API_SCOPES.INTEGRATIONS_READ]);
    const { data, error } = await createPlatformClient()
      .from('integrations_config')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) {
      console.error('[GET /api/v1/integrations] read failed:', error.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to read integrations configuration');
    }
    const row = redactCapiToken((data ?? {}) as Record<string, unknown>) as Record<string, unknown>;
    return jsonResponse(
      successResponse({
        ...Object.fromEntries(READABLE_FIELDS.map((field) => [field, row[field] ?? null])),
        facebook_capi_token_set: row.facebook_capi_token_set ?? false,
        updated_at: row.updated_at ?? null,
      }),
      request
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticate(request, [API_SCOPES.INTEGRATIONS_WRITE]);
    const body = await parseJsonBody<Record<string, unknown>>(request);

    const unknownFields = Object.keys(body).filter((key) => !allowedFieldSet.has(key));
    if (unknownFields.length > 0) {
      return apiError(request, 'INVALID_INPUT', `Unsupported fields: ${unknownFields.join(', ')}`);
    }

    if (Object.keys(body).length === 0) {
      return apiError(request, 'INVALID_INPUT', 'At least one integration field is required');
    }

    const updates: UpdatePayload = {};
    const errors: Record<string, string[]> = {};

    for (const field of ALLOWED_FIELDS) {
      if (!(field in body)) continue;
      const value = body[field];

      if (BOOLEAN_FIELDS.has(field)) {
        if (typeof value !== 'boolean') {
          errors[field] = ['Must be a boolean'];
          continue;
        }
        updates[field] = value;
        continue;
      }

      if (value === null) {
        updates[field] = null;
        continue;
      }

      if (field === 'external_consent') {
        if (typeof value !== 'object' || Array.isArray(value)) {
          errors[field] = ['Must be an object or null'];
          continue;
        }
        updates[field] = value;
        continue;
      }

      if (typeof value !== 'string') {
        errors[field] = ['Must be a string or null'];
        continue;
      }

      updates[field] = value.trim() === '' ? null : value.trim();
    }

    if (Object.keys(errors).length > 0) {
      return apiError(request, 'INVALID_INPUT', 'Invalid integration fields', errors);
    }

    const restricted = FULL_ACCESS_FIELDS.filter((field) => updates[field] != null);
    if (restricted.length > 0 && !hasAllScopes(auth.scopes, [...FULL_ACCESS_SCOPES])) {
      return apiError(request, 'FORBIDDEN', `Changing ${restricted.join(', ')} needs an API key with full access or the admin panel`);
    }

    const result = await saveIntegrationsConfig(updates as IntegrationsInput, {
      userId: auth.admin.userId,
      apiKeyId: auth.method === 'api_key' ? auth.apiKey.id : null,
    });
    if (!result.success) {
      return apiError(request, result.code, result.code === 'INVALID_INPUT' ? 'Invalid integration fields' : result.error, result.details);
    }

    return jsonResponse(successResponse(result.data), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
