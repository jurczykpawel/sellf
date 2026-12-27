import 'server-only'

import { revalidatePath, revalidateTag } from 'next/cache'
import { prepareExternalConsent } from '@/lib/consent/external/snippet'
import type { AdapterId, ExternalConsentSettings } from '@/lib/consent/external/settings'
import { isDemoMode, DEMO_MODE_ERROR } from '@/lib/demo-guard'
import { capiTokenUpdateColumns } from '@/lib/integrations/capi-token'
import { normalizeLicenseDomain } from '@/lib/license-keys/domain'
import { parseLicenseClaims } from '@/lib/license-keys/format'
import { refreshPlatformRevocation } from '@/lib/license/platform-revocation'
import { checkFeature, verifyPlatformLicenseToken } from '@/lib/license/resolve'
import { createPlatformClient } from '@/lib/supabase/admin'
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url'
import { validateIntegrations, type IntegrationsInput } from '@/lib/validations/integrations'
import type { Json } from '@/types/database'

export type SaveIntegrationsResult =
  | { success: true; data: { id: number; updated_at: string; changed_fields: string[]; detected_consent_adapter: AdapterId | null } }
  | { success: false; code: 'INVALID_INPUT' | 'FORBIDDEN' | 'INTERNAL_ERROR'; error: string; details?: Record<string, string[]>; licenseError?: 'invalid' | 'revoked' }

const FAILED = { success: false, code: 'INTERNAL_ERROR', error: 'Failed to update integrations configuration' } as const
const invalid = (details: Record<string, string[]>) => ({ success: false, code: 'INVALID_INPUT', error: 'Invalid fields', details }) as const

/** The one save of the integrations config (panel and API v1); the RPC writes the row and its audit entry. */
export async function saveIntegrationsConfig(
  values: IntegrationsInput,
  actor: { userId: string; apiKeyId?: string | null },
): Promise<SaveIntegrationsResult> {
  if (isDemoMode()) return { success: false, code: 'FORBIDDEN', error: DEMO_MODE_ERROR }
  // An emptied or space-padded GA4 id: '' means "not set" (the column's CHECK refuses an empty string).
  if (typeof values.ga4_measurement_id === 'string') {
    values = { ...values, ga4_measurement_id: values.ga4_measurement_id.trim() || null }
  }
  const validation = validateIntegrations(values)
  if (!validation.isValid) return invalid(validation.errors)

  if (values.sellf_license) {
    const domain = normalizeLicenseDomain(getCanonicalOriginOrNull())
    const verify = async () => domain ? verifyPlatformLicenseToken(values.sellf_license!, domain) : null
    let license = await verify()
    const order = parseLicenseClaims(values.sellf_license)?.order
    // A save is the one moment the answer must be current: the seller may have just restored it.
    if (order && (license?.valid || license?.reason === 'revoked')) {
      await refreshPlatformRevocation(order, { force: true })
      license = await verify()
    }
    if (!license?.valid) {
      const licenseError = license?.reason === 'revoked' ? 'revoked' as const : 'invalid' as const
      // details is the API v1 answer; the panel translates licenseError.
      return { ...invalid({ sellf_license: [licenseError === 'revoked' ? 'This license has been revoked' : 'License validation failed'] }), licenseError }
    }
  }

  const { facebook_capi_token: capiToken, ...rest } = values
  let detected: AdapterId | null = null
  if (rest.external_consent != null) {
    const prepared = prepareExternalConsent(rest.external_consent)
    if (!prepared.ok) return invalid({ external_consent: prepared.errors })
    rest.external_consent = prepared.value satisfies ExternalConsentSettings
    detected = prepared.detected
  }

  let tokenColumns: Awaited<ReturnType<typeof capiTokenUpdateColumns>>
  try {
    tokenColumns = await capiTokenUpdateColumns(capiToken)
  } catch (error) {
    console.error('[saveIntegrationsConfig] CAPI token encryption failed:', error instanceof Error ? error.message : 'Unknown error')
    return { ...FAILED, error: 'Could not encrypt the CAPI token. Check that APP_ENCRYPTION_KEY is configured.' }
  }

  const admin = createPlatformClient()
  // Only a save that touches the external banner asks the licence: a running mode keeps working without Pro.
  const touchesExternal = values.consent_provider === 'external' || 'external_consent' in values
  const { data, error } = await admin.rpc('update_integrations_config', {
    p_values: { ...rest, ...tokenColumns } as unknown as Json,
    p_actor: actor.userId,
    p_api_key_id: actor.apiKeyId ?? undefined,
    p_external_consent_allowed: touchesExternal && (await checkFeature('external-consent-banner', { dataClient: admin })),
  })
  const result = data as { success?: boolean; code?: string; id?: number; updated_at?: string; changed_fields?: string[] } | null

  if (error || !result) {
    console.error('[saveIntegrationsConfig] update failed:', error?.message ?? 'no result')
    return FAILED
  }
  if (!result.success) {
    if (result.code === 'FEATURE_REQUIRED') return { success: false, code: 'FORBIDDEN', error: 'Banner from your site requires a Pro license' }
    if (result.code === 'INVALID') return { success: false, code: 'INVALID_INPUT', error: 'Invalid fields' }
    if (result.code === 'FORBIDDEN') return { success: false, code: 'FORBIDDEN', error: 'Not allowed to change integrations' }
    return FAILED
  }

  revalidatePath('/dashboard/integrations')
  revalidateTag('integrations-config', { expire: 0 })
  return {
    success: true,
    data: { id: result.id!, updated_at: result.updated_at!, changed_fields: result.changed_fields ?? [], detected_consent_adapter: detected },
  }
}
