'use server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Database } from '@/types/database'
import { requireAdminApi } from '@/lib/auth-server'
import { withAdminAuth } from '@/lib/actions/admin-auth'
import { decryptSecret, encryptSecret } from '@/lib/services/secret-encryption'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limiting'
import Stripe from 'stripe'
import { z } from 'zod'
import { isDemoMode, DEMO_MODE_ERROR } from '@/lib/demo-guard'
import { getStripeMode, invalidateStripeCache, stripeKeyMode } from '@/lib/stripe/server'
import { ENV_CONFIG_SENTINEL, getDecryptedStripeKeyInternal, getStripeConfigReadability } from '@/lib/stripe/internal-config'
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url'
import type {
  StripeConfigSummary,
  StripeMode,
  StripeKeyPrefix,
  KeyFormatValidationResult,
  PermissionStatus,
  PermissionVerificationResult,
  ActionResponse,
  SaveConfigResponse,
  SaveConfigResult,
  StripeKeySourceInfo,
  DeleteConfigResponse,
  ValidateKeyResponse,
  TestConnectionResponse,
  VerifyPermissionsResponse,
  CreateStripeConfigInput,
  RegisterWebhookResponse,
  WebhookRegistrationInfo,
} from '@/types/stripe-config'
import {
  findExistingWebhookEndpoint,
  buildWebhookParams,
  getWebhookRegistrationStatus,
  webhookSecretMatchesEnvKey,
} from '@/lib/stripe/webhook-registration'
import { STRIPE_API_VERSION } from '@/lib/constants'
import { webhookSecretUsable } from '@/lib/stripe/webhook-secret-key'
import { STRIPE_PANEL_CHECK_OPTIONS } from '@/lib/stripe/panel-check-options'
import {
  STRIPE_KEY_PERMISSIONS,
  STRIPE_KEY_PERMISSIONS_VERSION,
  needsStripeKeyRecheck,
  unconfirmedWritePermissions,
} from '@/lib/stripe/key-permissions'
import { revalidatePath } from 'next/cache'

/**
 * Validates Stripe API key format
 */
export async function validateStripeKeyFormat(apiKey: string): Promise<KeyFormatValidationResult> {
  const errors: string[] = []

  // Trim whitespace
  const trimmedKey = apiKey.trim()

  // Check if empty
  if (!trimmedKey) {
    errors.push('API key is required')
    return { isValid: false, errors }
  }

  // Check minimum length (Stripe keys are typically 30+ characters)
  if (trimmedKey.length < 30) {
    errors.push('API key is too short (minimum 30 characters)')
  }

  // Detect prefix and mode (the same rule as the running mode: getStripeMode)
  const detectedMode: StripeMode | undefined = stripeKeyMode(trimmedKey) ?? undefined
  const detectedPrefix = detectedMode ? (trimmedKey.slice(0, 8) as StripeKeyPrefix) : undefined
  if (!detectedMode) {
    errors.push('Invalid key prefix. Must start with rk_test_, rk_live_, sk_test_, or sk_live_')
  }

  // Check for valid characters (alphanumeric + underscores)
  if (!/^[a-zA-Z0-9_]+$/.test(trimmedKey)) {
    errors.push('API key contains invalid characters')
  }

  return {
    isValid: errors.length === 0,
    errors,
    detectedMode,
    detectedPrefix,
  }
}

/**
 * Tests connection to Stripe API and retrieves account info
 */
export async function testStripeKeyConnection(apiKey: string): Promise<TestConnectionResponse> {
  // The demo admin login is public, so the demo checks no key for anybody.
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  try {
    // Admin-only: prevent using this server as a proxy to validate stolen Stripe keys
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return { success: false, error: 'Unauthorized', errorCode: 'UNAUTHORIZED' }
    }
    await requireAdminApi(supabase)
    if (!(await checkRateLimit('stripe_key_test', 20, 10, user.id))) {
      return { success: false, error: 'Too many checks. Try again in a few minutes.', errorCode: 'RATE_LIMITED' }
    }

    // Validate format first
    const formatValidation = await validateStripeKeyFormat(apiKey)
    if (!formatValidation.isValid) {
      return {
        success: false,
        error: formatValidation.errors.join(', '),
        errorCode: 'INVALID_FORMAT',
      }
    }

    // Initialize Stripe client with the provided key
    const stripe = new Stripe(apiKey.trim(), {
      apiVersion: STRIPE_API_VERSION,
      typescript: true,
    })

    // Test connection by retrieving account info
    const account = await stripe.accounts.retrieve(null)

    return {
      success: true,
      data: {
        success: true,
        accountId: account.id,
        accountName: account.business_profile?.name || account.email || 'Unknown',
      },
    }
  } catch (error) {
    if (error instanceof Stripe.errors.StripeAuthenticationError) {
      return {
        success: false,
        error: 'Invalid API key. Please check your key and try again.',
        errorCode: 'AUTHENTICATION_FAILED',
      }
    }

    if (error instanceof Stripe.errors.StripePermissionError) {
      return {
        success: false,
        error: 'API key does not have permission to retrieve account information.',
        errorCode: 'PERMISSION_DENIED',
      }
    }

    if (error instanceof Stripe.errors.StripeAPIError) {
      console.error('[testStripeKeyConnection] Stripe API error:', error)
      return {
        success: false,
        error: 'Stripe API error occurred. Please try again later.',
        errorCode: error.code || 'API_ERROR',
      }
    }

    console.error('[testStripeKeyConnection] Error:', error)
    return {
      success: false,
      error: 'Failed to test Stripe connection',
      errorCode: 'UNKNOWN_ERROR',
    }
  }
}

/** Registry ids the seller ticked; anything else is refused before Stripe is called. */
const confirmedWritesSchema = z.array(z.string().max(64)).max(50)

/**
 * The one permission check for the wizard and Settings → Payments. Read access is proven with
 * read probes only (list limit 1 / retrieve settings), never creating anything in Stripe. Write
 * access cannot be proven that way, so for a restricted key every required Write permission must
 * be confirmed by the seller (`confirmedWrites`, compared with the current registry here, on the
 * server). `allGranted` — the only value ever stored as `permissions_verified` — needs both.
 *
 * A probe Stripe refuses with a permission error is missing; a refused key (invalid, revoked,
 * expired) is `keyRejected`, reported once; any other failure (rate limit, network) is unchecked,
 * so the seller retries instead of changing a key that may be fine.
 */
async function checkStripeKeyPermissions(
  apiKey: string,
  confirmedWrites: readonly string[]
): Promise<PermissionVerificationResult> {
  const stripe = new Stripe(apiKey, { apiVersion: STRIPE_API_VERSION, typescript: true })
  const probed = STRIPE_KEY_PERMISSIONS.flatMap(p => (p.readProbe ? [{ ...p, readProbe: p.readProbe }] : []))
  let keyRejected = false
  const permissions = await Promise.all(
    probed.map(async (p): Promise<PermissionStatus> => {
      const status: PermissionStatus = {
        id: p.id,
        resource: p.dashboardName,
        stripePermission: p.stripePermission,
        operation: p.access,
        required: p.level === 'required',
        verified: false,
      }
      try {
        await p.readProbe(stripe)
        status.verified = true
      } catch (error) {
        if (error instanceof Stripe.errors.StripeAuthenticationError) {
          keyRejected = true
        } else if (error instanceof Stripe.errors.StripePermissionError) {
          status.errorMessage = `Missing Stripe permission ${p.dashboardName} (${p.stripePermission}_read)`
        } else {
          status.checkFailed = true
          status.errorMessage = `Could not check ${p.dashboardName} (${p.stripePermission}_read)`
        }
      }
      return status
    })
  )
  if (keyRejected) {
    return { allGranted: false, permissions, missingPermissions: [], uncheckedPermissions: [], unconfirmedWrites: [], keyRejected }
  }
  const missingPermissions = permissions.filter(p => p.required && !p.verified && !p.checkFailed)
  const uncheckedPermissions = permissions.filter(p => p.checkFailed)
  const unconfirmedWrites = unconfirmedWritePermissions(apiKey, confirmedWrites)
  return {
    allGranted:
      missingPermissions.length === 0 && !uncheckedPermissions.some(p => p.required) && unconfirmedWrites.length === 0,
    permissions,
    missingPermissions,
    uncheckedPermissions,
    unconfirmedWrites,
    keyRejected,
  }
}

/**
 * Verifies that the API key has all required permissions (Read probed, Write confirmed by the seller)
 */
export async function verifyStripeKeyPermissions(
  apiKey: string,
  confirmedWrites: readonly string[] = []
): Promise<VerifyPermissionsResponse> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  try {
    // Admin-only: prevent using this server as a proxy to validate stolen Stripe keys
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return { success: false, error: 'Unauthorized' }
    }
    await requireAdminApi(supabase)
    if (!(await checkRateLimit('stripe_key_verify', 20, 10, user.id))) {
      return { success: false, error: 'Too many checks. Try again in a few minutes.', errorCode: 'RATE_LIMITED' }
    }

    const confirmed = confirmedWritesSchema.safeParse(confirmedWrites)
    if (!confirmed.success) {
      return { success: false, error: 'Invalid permission confirmation', errorCode: 'INVALID_INPUT' }
    }
    return { success: true, data: await checkStripeKeyPermissions(apiKey.trim(), confirmed.data) }
  } catch (error) {
    console.error('[verifyStripeKeyPermissions] Error:', error)
    return {
      success: false,
      error: 'Failed to verify Stripe key permissions',
      errorCode: 'PERMISSION_CHECK_FAILED',
    }
  }
}

/**
 * Complete validation: format + connection + permissions
 */
export async function validateStripeKey(
  apiKey: string,
  expectedMode?: StripeMode,
  confirmedWrites: readonly string[] = []
): Promise<ValidateKeyResponse> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  // Step 1: Format validation
  const formatValidation = await validateStripeKeyFormat(apiKey)

  if (!formatValidation.isValid) {
    return {
      success: true,
      data: {
        isValid: false,
        formatValidation,
      },
    }
  }

  // Check if mode matches expected mode
  if (expectedMode && formatValidation.detectedMode !== expectedMode) {
    return {
      success: true,
      data: {
        isValid: false,
        formatValidation: {
          ...formatValidation,
          isValid: false,
          errors: [
            ...formatValidation.errors,
            `You selected ${expectedMode} mode but pasted a ${formatValidation.detectedMode} key`,
          ],
        },
      },
    }
  }

  // Step 2: Connection test
  const connectionTest = await testStripeKeyConnection(apiKey)

  if (!connectionTest.success || !connectionTest.data?.success) {
    return {
      success: true,
      data: {
        isValid: false,
        formatValidation,
        connectionTest: connectionTest.data || {
          success: false,
          error: connectionTest.error,
          errorCode: connectionTest.errorCode,
        },
      },
    }
  }

  // Step 3: Permission verification
  const permissionVerification = await verifyStripeKeyPermissions(apiKey, confirmedWrites)

  if (!permissionVerification.success || !permissionVerification.data) {
    return {
      success: true,
      data: {
        isValid: false,
        formatValidation,
        connectionTest: connectionTest.data,
        permissionVerification: {
          allGranted: false,
          permissions: [],
          missingPermissions: [],
          uncheckedPermissions: [],
          unconfirmedWrites: [],
          keyRejected: false,
        },
      },
    }
  }

  return {
    success: true,
    data: {
      isValid: permissionVerification.data.allGranted,
      formatValidation,
      connectionTest: connectionTest.data,
      permissionVerification: permissionVerification.data,
    },
  }
}

/**
 * What the mode's active configuration proves about its webhook for a new key: the endpoint the new key
 * can see in its own Stripe account (same account for rows saved without account_id), and whether the
 * stored signing secret still decrypts (a secret nobody can decrypt is not carried over).
 */
async function webhookCarryEvidence(mode: StripeMode, apiKey: string): Promise<{ seenEndpointId: string | null; secretReadable: boolean }> {
  const { webhookSecretReadable } = await getStripeConfigReadability(mode)
  const { data } = await createAdminClient()
    .from('stripe_configurations')
    .select('webhook_endpoint_id, account_id')
    .eq('mode', mode)
    .eq('is_active', true)
    .maybeSingle()
  if (!data?.webhook_endpoint_id || data.account_id) return { seenEndpointId: null, secretReadable: webhookSecretReadable }
  try {
    const stripe = new Stripe(apiKey, { apiVersion: STRIPE_API_VERSION })
    return { seenEndpointId: (await stripe.webhookEndpoints.retrieve(data.webhook_endpoint_id)).id, secretReadable: webhookSecretReadable }
  } catch {
    return { seenEndpointId: null, secretReadable: webhookSecretReadable }
  }
}

/**
 * Saves a new Stripe key as the mode's active configuration (encrypted). One RPC replaces the old
 * row with its audit entry and keeps the webhook when the key belongs to the same Stripe account;
 * `webhook: 'setup_required'` tells the wizard the new account needs its own webhook.
 */
export async function saveStripeConfig(input: CreateStripeConfigInput): Promise<SaveConfigResponse> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  // Platform admin only — sellers use Stripe Connect, not raw API keys
  return withAdminAuth(async ({ user }) => {
    const dataClient = createAdminClient()
    const validation = await validateStripeKey(input.apiKey, input.mode, input.confirmedWrites ?? [])
    if (!validation.success || !validation.data?.isValid) {
      return {
        success: false,
        error: 'API key validation failed',
        errorCode: 'VALIDATION_FAILED',
      }
    }

    const apiKey = input.apiKey.trim()
    const encrypted = await encryptSecret(apiKey)
    const evidence = await webhookCarryEvidence(input.mode, apiKey)
    const { data, error } = await dataClient.rpc('replace_stripe_configuration', {
      p_mode: input.mode,
      p_encrypted_key: encrypted.encryptedKey,
      p_encryption_iv: encrypted.iv,
      p_encryption_tag: encrypted.tag,
      p_key_last_4: apiKey.slice(-4),
      p_key_prefix: validation.data.formatValidation.detectedPrefix!,
      p_permissions_verified: validation.data.permissionVerification?.allGranted === true,
      p_permissions_registry_version: STRIPE_KEY_PERMISSIONS_VERSION,
      p_account_id: validation.data.connectionTest?.accountId || undefined,
      p_seen_endpoint_id: evidence.seenEndpointId ?? undefined,
      p_webhook_secret_readable: evidence.secretReadable,
      p_performed_by: user.id,
    })

    if (error) {
      console.error('Failed to save Stripe configuration:', error)
      return {
        success: false,
        error: 'Failed to save configuration to database',
        errorCode: 'DATABASE_ERROR',
      }
    }

    if ((data as { error?: string } | null)?.error === 'concurrent_save') {
      return {
        success: false,
        error: 'Another save of this Stripe key finished at the same time. Check the key and save again.',
        errorCode: 'CONCURRENT_SAVE',
      }
    }

    // Invalidate cached Stripe instance so the new key is used immediately
    invalidateStripeCache()

    revalidatePath('/dashboard/settings')

    return { success: true, data: data as unknown as SaveConfigResult }
  })
}

/**
 * The one reading of the running mode's Stripe state, for a stored key and for STRIPE_SECRET_KEY.
 * With the env key the active row (if any) is the sentinel that holds its webhook registration and
 * its last permission check. Callers verify the admin first.
 */
async function readActiveStripeSource() {
  const mode = getStripeMode()
  const envKey = process.env.STRIPE_SECRET_KEY || null
  const readability = await getStripeConfigReadability(mode)
  const dbConfigured = readability.configured && readability.keyReadable
  const activeSource: StripeKeySourceInfo['activeSource'] = dbConfigured ? 'db' : envKey ? 'env' : 'none'
  const { data: row, error } = await createAdminClient()
    .from('stripe_configurations')
    .select('id, encryption_iv, key_prefix, key_last_4, permissions_verified, permissions_registry_version, webhook_endpoint_id')
    .eq('mode', mode)
    .eq('is_active', true)
    .maybeSingle()
  if (error) throw new Error(`Failed to read the Stripe configuration: ${error.message}`)
  return { mode, envKey, activeSource, readability, row }
}

/** A stored permission check counts only for the env key it was made with. */
function envKeyStatus(envKey: string, row: Awaited<ReturnType<typeof readActiveStripeSource>>['row']) {
  const checked = row?.encryption_iv === ENV_CONFIG_SENTINEL && row.key_last_4 === envKey.slice(-4) && row.key_prefix === envKey.slice(0, 8)
  return {
    restricted: envKey.startsWith('rk_'),
    needsCheck: needsStripeKeyRecheck({
      key_prefix: envKey.slice(0, 8),
      permissions_verified: checked && row.permissions_verified,
      permissions_registry_version: checked ? row.permissions_registry_version : null,
    }),
  }
}

/**
 * Stores the permission check of the env key on its sentinel row, through the audited RPC that
 * keeps the registered webhook. A row holding a stored (unreadable) key is left alone.
 */
async function recheckEnvKey(confirmedWrites: readonly string[], userId: string): Promise<VerifyPermissionsResponse> {
  const { mode, envKey, activeSource, row } = await readActiveStripeSource()
  if (activeSource !== 'env' || !envKey || !stripeKeyMode(envKey) || (row && row.encryption_iv !== ENV_CONFIG_SENTINEL)) {
    return { success: false, error: 'Configuration not found', errorCode: 'NOT_FOUND' }
  }
  const result = await checkStripeKeyPermissions(envKey, confirmedWrites)
  if (result.uncheckedPermissions.length > 0) return { success: true, data: result }
  // With the same key the webhook stays; another key has to find the endpoint in its own account.
  const seenEndpointId = row && !webhookSecretMatchesEnvKey(row, envKey)
    ? (await webhookCarryEvidence(mode, envKey)).seenEndpointId
    : row?.webhook_endpoint_id
  const { data, error } = await createAdminClient().rpc('replace_stripe_configuration', {
    p_mode: mode,
    p_encrypted_key: ENV_CONFIG_SENTINEL,
    p_encryption_iv: ENV_CONFIG_SENTINEL,
    p_encryption_tag: ENV_CONFIG_SENTINEL,
    p_key_last_4: envKey.slice(-4),
    p_key_prefix: envKey.slice(0, 8),
    p_permissions_verified: result.allGranted,
    p_permissions_registry_version: STRIPE_KEY_PERMISSIONS_VERSION,
    p_seen_endpoint_id: seenEndpointId ?? undefined,
    p_webhook_secret_readable: true,
    p_performed_by: userId,
  })
  if (error || (data as { error?: string } | null)?.error) {
    console.error('[recheckStripeKeyPermissions] Save error:', error)
    return { success: false, error: 'Failed to save the check result', errorCode: 'DATABASE_ERROR' }
  }
  return { success: true, data: result }
}

const configIdSchema = z.string().uuid()

/**
 * Checks a saved key again with the wizard's check (Settings → Payments, "Check permissions
 * again"): the same Read probes and the same Write confirmations. Stores the result with the
 * registry version it was checked against. A check Stripe could not answer changes nothing; a
 * key Stripe refuses is stored as not verified (it cannot take payments; a new key replaces it).
 * Called only on the admin's click, never on page load. 'env' checks STRIPE_SECRET_KEY.
 */
export async function recheckStripeKeyPermissions(
  configId: string,
  confirmedWrites: readonly string[] = []
): Promise<VerifyPermissionsResponse> {
  return withAdminAuth(async ({ user }) => {
    const dataClient = createAdminClient()
    const confirmed = confirmedWritesSchema.safeParse(confirmedWrites)
    if ((configId !== 'env' && !configIdSchema.safeParse(configId).success) || !confirmed.success) {
      return { success: false, error: 'Invalid configuration id', errorCode: 'INVALID_INPUT' }
    }
    const limit = RATE_LIMITS.STRIPE_KEY_RECHECK
    if (!(await checkRateLimit(limit.actionType, limit.maxRequests, limit.windowMinutes, user.id))) {
      return { success: false, error: 'Too many checks. Try again in a few minutes.', errorCode: 'RATE_LIMITED' }
    }

    if (configId === 'env') return recheckEnvKey(confirmed.data, user.id)

    const { data: config, error: readError } = await dataClient
      .from('stripe_configurations')
      .select('id, encrypted_key, encryption_iv, encryption_tag')
      .eq('id', configId)
      .eq('is_active', true)
      .maybeSingle()
    if (readError) {
      console.error('[recheckStripeKeyPermissions] Read error:', readError)
      return { success: false, error: 'Failed to read configuration', errorCode: 'DATABASE_ERROR' }
    }
    if (!config || config.encryption_iv === ENV_CONFIG_SENTINEL) {
      return { success: false, error: 'Configuration not found', errorCode: 'NOT_FOUND' }
    }

    const apiKey = await decryptSecret({
      encrypted_key: config.encrypted_key,
      encryption_iv: config.encryption_iv,
      encryption_tag: config.encryption_tag,
    })
    const result = await checkStripeKeyPermissions(apiKey, confirmed.data)
    if (result.uncheckedPermissions.length > 0) return { success: true, data: result }

    const { error: updateError } = await dataClient
      .from('stripe_configurations')
      .update({
        permissions_verified: result.allGranted,
        permissions_registry_version: STRIPE_KEY_PERMISSIONS_VERSION,
        last_validated_at: new Date().toISOString(),
      })
      .eq('id', configId)
    if (updateError) {
      console.error('[recheckStripeKeyPermissions] Update error:', updateError)
      return { success: false, error: 'Failed to save the check result', errorCode: 'DATABASE_ERROR' }
    }
    return { success: true, data: result }
  }, { mutating: true })
}

/**
 * Deletes a Stripe configuration
 */
export async function deleteStripeConfig(id: string): Promise<DeleteConfigResponse> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  // Platform admin only — sellers cannot delete Stripe configurations
  return withAdminAuth(async () => {
    if (!configIdSchema.safeParse(id).success) {
      return { success: false, error: 'Invalid configuration id', errorCode: 'INVALID_INPUT' }
    }
    const dataClient = createAdminClient();
    const { error } = await dataClient.from('stripe_configurations').delete().eq('id', id)

    if (error) {
      console.error('Failed to delete Stripe configuration:', error)
      return {
        success: false,
        error: 'Failed to delete configuration',
        errorCode: 'DATABASE_ERROR',
      }
    }

    // The next payment must not use the client built from the deleted key.
    invalidateStripeCache()

    revalidatePath('/dashboard/settings')

    return { success: true }
  })
}

/**
 * Returns the connected Stripe account name and ID by calling Stripe API live.
 * Uses DB config if available, falls back to STRIPE_SECRET_KEY env var.
 * Returns null in demo mode or when no key is configured.
 */
export async function getStripeAccountInfo(): Promise<{ accountId: string | null; accountName: string | null } | null> {
  if (isDemoMode()) return null
  try {
    const supabase = await createClient()
    try { await requireAdminApi(supabase) } catch { return null }
    const apiKey = await getDecryptedStripeKeyInternal(getStripeMode()) || process.env.STRIPE_SECRET_KEY
    if (!apiKey) return null

    const stripe = new Stripe(apiKey, { apiVersion: STRIPE_API_VERSION })
    const account = await stripe.accounts.retrieve(null)
    const anyAccount = account as { business_profile?: { name?: string | null }; email?: string | null }
    return {
      accountId: account.id,
      accountName: anyAccount.business_profile?.name || anyAccount.email || null,
    }
  } catch (error) {
    console.error('[getStripeAccountInfo] Error:', error)
    return null
  }
}

/**
 * Detects the active Stripe key source (db, env, or none).
 * Must live here (in a 'use server' file) so process.env is accessible
 * when called from client components.
 */
export async function getStripeKeySource(): Promise<StripeKeySourceInfo> {
  const supabase = await createClient()
  try { await requireAdminApi(supabase) } catch { return { activeSource: 'none', dbConfigured: false, envConfigured: false, dbUnreadable: false } }
  const { envKey, activeSource, readability, row } = await readActiveStripeSource()
  // A stored key that cannot be decrypted is replaced by the env key (or by nothing) without it:
  // Settings shows it instead of keeping it in the server log only.
  return {
    activeSource,
    dbConfigured: activeSource === 'db',
    envConfigured: envKey !== null,
    dbUnreadable: readability.configured && !readability.keyReadable,
    ...(activeSource === 'env' && envKey ? { envKey: envKeyStatus(envKey, row) } : {}),
  }
}

/**
 * Lists all Stripe configurations (active and inactive)
 */
export async function listStripeConfigs(): Promise<ActionResponse<StripeConfigSummary[]>> {
  // Platform admin only — sellers don't manage platform Stripe keys
  return withAdminAuth(async () => {
    const dataClient = createAdminClient();
    const { data, error } = await dataClient
      .from('stripe_configurations')
      // Only what the panel shows: the encrypted key and webhook secret stay on the server.
      .select('id, mode, is_active, key_prefix, key_last_4, permissions_verified, permissions_registry_version, account_id, created_at, expires_at')
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Failed to list Stripe configurations:', error)
      return {
        success: false,
        error: 'Failed to retrieve configurations',
        errorCode: 'DATABASE_ERROR',
      }
    }

    return { success: true, data: data as StripeConfigSummary[] }
  })
}

/**
 * Returns the webhook registration info for the running mode. A registration made in the panel is
 * stored; with an env key and none stored, Stripe itself is asked (the endpoint may have been
 * created in its dashboard or by a deploy script). Never changes anything.
 */
export async function getWebhookRegistrationInfo(): Promise<WebhookRegistrationInfo> {
  try {
    const supabase = await createClient()
    try { await requireAdminApi(supabase) } catch { return { status: 'not_registered', endpointId: null } }

    const { envKey, activeSource, row } = await readActiveStripeSource()
    // A registration made with another env key does not count: its secret is not used.
    const otherKey = !!row && activeSource === 'env' && !!envKey && !await webhookSecretUsable(row, envKey)
    const registered = otherKey ? null : row
    const stored = { status: getWebhookRegistrationStatus(registered), endpointId: registered?.webhook_endpoint_id ?? null }
    if (stored.endpointId || activeSource !== 'env' || !envKey) return stored

    const siteUrl = getCanonicalOriginOrNull()
    // Without a signing secret the events of any endpoint are refused.
    if (!siteUrl || !process.env.STRIPE_WEBHOOK_SECRET) return stored
    const stripe = new Stripe(envKey, { apiVersion: STRIPE_API_VERSION, ...STRIPE_PANEL_CHECK_OPTIONS })
    const { data } = await stripe.webhookEndpoints.list({ limit: 100 })
    const found = findExistingWebhookEndpoint(data.filter(e => e.status === 'enabled' && !(otherKey && e.id === row?.webhook_endpoint_id)), `${siteUrl}/api/webhooks/stripe`)
    return found ? { status: 'registered', endpointId: found.id } : stored
  } catch (error) {
    console.error('[getWebhookRegistrationInfo] Error:', error)
    return { status: 'unknown', endpointId: null }
  }
}

/**
 * Registers (or updates) a Stripe webhook endpoint for this Sellf installation.
 *
 * Idempotent: if an endpoint with our URL already exists in Stripe, updates its
 * API version and events instead of creating a new one.
 *
 * Stores the signing secret (AES-256-GCM encrypted) in the active DB config row
 * so STRIPE_WEBHOOK_SECRET env var is no longer required for DB-config installs.
 */
export async function createStripeWebhookEndpoint(): Promise<RegisterWebhookResponse> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }

  try {
    const supabase = await createClient()
    await requireAdminApi(supabase)

    const siteUrl = getCanonicalOriginOrNull()
    if (!siteUrl) {
      return { success: false, error: 'SITE_URL is not set', errorCode: 'CONFIGURATION_ERROR' }
    }

    const webhookUrl = `${siteUrl}/api/webhooks/stripe`
    // The mode verifyWebhookSignature reads the secret for (lib/stripe/server.ts)
    const mode = getStripeMode()
    const apiKey = await getDecryptedStripeKeyInternal(mode) || process.env.STRIPE_SECRET_KEY
    if (!apiKey) {
      return { success: false, error: 'Stripe is not configured', errorCode: 'CONFIGURATION_ERROR' }
    }
    const stripe = new Stripe(apiKey, { apiVersion: STRIPE_API_VERSION })
    const params = buildWebhookParams(webhookUrl)

    // Find existing endpoint for our URL
    const allEndpoints = await stripe.webhookEndpoints.list({ limit: 100 })
    const existing = findExistingWebhookEndpoint(allEndpoints.data, webhookUrl)

    // Always delete existing endpoint and recreate — ensures we always get a fresh
    // signing secret that can be saved (Stripe only exposes the secret at creation time)
    if (existing) {
      await stripe.webhookEndpoints.del(existing.id)
    }
    const created = await stripe.webhookEndpoints.create(params)
    const endpointId = created.id
    const signingSecret = created.secret

    // Persist to DB
    const update: Database['public']['Tables']['stripe_configurations']['Update'] = { webhook_endpoint_id: endpointId }

    if (signingSecret) {
      const encrypted = await encryptSecret(signingSecret)
      update.webhook_signing_secret_enc = encrypted.encryptedKey
      update.webhook_signing_iv = encrypted.iv
      update.webhook_signing_tag = encrypted.tag
    }

    // UPDATE this mode's active row (DB-config installs); the other mode's row has its own account
    const db = createAdminClient()
    const { data: active } = await db
      .from('stripe_configurations')
      .select('id, encryption_iv')
      .eq('mode', mode)
      .eq('is_active', true)
      .maybeSingle()

    if (active) {
      // A sentinel row names the env key this webhook was registered with.
      const { error: dbError } = await db
        .from('stripe_configurations')
        .update(active.encryption_iv === ENV_CONFIG_SENTINEL
          ? { ...update, key_last_4: apiKey.slice(-4), key_prefix: apiKey.slice(0, 8) }
          : update)
        .eq('id', active.id)
      if (dbError) {
        console.error('[createStripeWebhookEndpoint] DB update failed:', dbError)
        return { success: false, error: 'Failed to save webhook registration', errorCode: 'DATABASE_ERROR' }
      }
    } else {
      // ENV-config install: no DB row exists — insert a sentinel row to track webhook registration.
      // Sentinel uses placeholder encryption fields that intentionally fail decryption so
      // getDecryptedStripeKeyInternal returns null → dbConfigured stays false → activeSource stays 'env'.
      const envKey = process.env.STRIPE_SECRET_KEY ?? ''
      const { error: dbError } = await db
        .from('stripe_configurations')
        .insert({
          ...update,
          mode,
          encrypted_key: ENV_CONFIG_SENTINEL,
          encryption_iv: ENV_CONFIG_SENTINEL,
          encryption_tag: ENV_CONFIG_SENTINEL,
          key_last_4: envKey.slice(-4) || 'env_',
          key_prefix: envKey.slice(0, 8) || 'env_',
          is_active: true,
        })
      if (dbError) {
        console.error('[createStripeWebhookEndpoint] DB insert sentinel failed:', dbError)
        return { success: false, error: 'Failed to save webhook registration', errorCode: 'DATABASE_ERROR' }
      }
    }

    revalidatePath('/[locale]/dashboard/settings', 'page')

    return {
      success: true,
      data: { status: 'registered', endpointId },
    }
  } catch (error) {
    console.error('[createStripeWebhookEndpoint] Error:', error)
    return {
      success: false,
      error: 'Failed to register Stripe webhook endpoint',
      errorCode: 'UNKNOWN_ERROR',
    }
  }
}

