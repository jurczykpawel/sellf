'use server'

import { withAdminClient } from '@/lib/actions/admin-auth'
import type { IntegrationsInput } from '@/lib/validations/integrations'
import { normalizeLicenseDomain } from '@/lib/license-keys/domain'
import { getEnvLicenseStatus } from '@/lib/license/env-status'
import { isDemoMode, DEMO_MODE_ERROR } from '@/lib/demo-guard'
import { redactCapiToken } from '@/lib/integrations/capi-token'
import { saveIntegrationsConfig } from '@/lib/integrations/save-config'
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url'

// --- GLOBAL CONFIG ---

const EDITABLE_INTEGRATION_FIELDS: Array<keyof IntegrationsInput> = [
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
  'sellf_license',
  'consent_provider',
  'external_consent',
]

/** What the settings forms receive. An explicit list: the table also holds stored secrets. */
const BROWSER_FIELDS = [...EDITABLE_INTEGRATION_FIELDS.filter(field => field !== 'facebook_capi_token'), 'facebook_capi_token_set', 'updated_at']

function pickEditableIntegrations(values: Record<string, unknown>): IntegrationsInput {
  const picked: IntegrationsInput = {}
  for (const field of EDITABLE_INTEGRATION_FIELDS) {
    if (field in values) {
      picked[field] = values[field] as never
    }
  }
  return picked
}

export async function getIntegrationsConfig() {
  return withAdminClient(async ({ dataClient }) => {
    const { data, error } = await dataClient.from('integrations_config').select('*').single()
    const envLicenseConfigured = Boolean(process.env.SELLF_LICENSE_KEY)
    const siteUrl = getCanonicalOriginOrNull()
    const platformDomain = normalizeLicenseDomain(siteUrl) ?? null
    const envLicenseStatus = await getEnvLicenseStatus(process.env.SELLF_LICENSE_KEY, platformDomain)

    if (error && error.code === 'PGRST116') {
      return {
        success: true as const,
        data: {
          cookie_consent_enabled: true,
          consent_logging_enabled: false,
          facebook_capi_token_set: false,
          sellf_license_env_configured: envLicenseConfigured,
          sellf_license_env_status: envLicenseStatus,
          sellf_license_status: null,
        } as Record<string, unknown>,
      }
    }
    if (error) return { success: false as const, error: error.message }
    // Validate the DB-stored token the same way the resolver does, so the UI can show full
    // status (valid/reason + tier + domain + expiry) — not just the signature snippet.
    const dbToken = (data as Record<string, unknown>)?.sellf_license as string | null | undefined
    const dbLicenseStatus = dbToken ? await getEnvLicenseStatus(dbToken, platformDomain) : null
    // The CAPI token never reaches the browser — only whether one is set.
    const row: Record<string, unknown> = redactCapiToken(data as Record<string, unknown>)
    return {
      success: true as const,
      data: {
        ...Object.fromEntries(BROWSER_FIELDS.map(field => [field, row[field] ?? null])),
        sellf_license_env_configured: envLicenseConfigured,
        sellf_license_env_status: envLicenseStatus,
        sellf_license_status: dbLicenseStatus,
      },
    }
  })
}

export async function updateIntegrationsConfig(values: IntegrationsInput) {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR }
  return withAdminClient(async ({ user }) => {
    const sanitizedValues = pickEditableIntegrations(values as Record<string, unknown>)
    const result = await saveIntegrationsConfig(sanitizedValues, { userId: user.id })
    if (result.success) return { success: true }
    return {
      success: false,
      error: result.error,
      errorCode: result.code,
      licenseError: result.licenseError,
      ...(result.details ? { details: result.details } : {}),
    }
  })
}
