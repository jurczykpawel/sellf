import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { decryptSecret } from '@/lib/services/secret-encryption'
import type { StripeConfiguration, StripeMode } from '@/types/stripe-config'
import { ENV_CONFIG_SENTINEL } from '@/lib/stripe/webhook-registration'
import { webhookSecretUsable } from '@/lib/stripe/webhook-secret-key'

export { ENV_CONFIG_SENTINEL }

async function readActiveStripeConfig(mode: StripeMode, onReadError?: () => void): Promise<StripeConfiguration | null> {
  try {
    const adminClient = createAdminClient()
    const { data, error } = await adminClient
      .from('stripe_configurations')
      .select('*')
      .eq('mode', mode)
      .eq('is_active', true)
      .single()

    if (error) {
      if (error.code === 'PGRST116') return null
      console.error('[readActiveStripeConfig] DB error:', error)
      onReadError?.()
      return null
    }
    return data as unknown as StripeConfiguration
  } catch (error) {
    console.error('[readActiveStripeConfig] Error:', error)
    onReadError?.()
    return null
  }
}

/** Log code when the running mode's stored key cannot be decrypted (Stripe then uses STRIPE_SECRET_KEY, if set). */
export const STRIPE_DB_KEY_UNREADABLE = 'STRIPE_DB_KEY_UNREADABLE'
/** Log code when the running mode's stored webhook signing secret cannot be decrypted. */
export const STRIPE_DB_WEBHOOK_SECRET_UNREADABLE = 'STRIPE_DB_WEBHOOK_SECRET_UNREADABLE'

type Encrypted = { encrypted_key: string | null; encryption_iv: string | null; encryption_tag: string | null }

async function decryptOrNull(value: Encrypted, code: string, mode: StripeMode): Promise<string | null> {
  if (!value.encrypted_key || !value.encryption_iv || !value.encryption_tag) return null
  try {
    return await decryptSecret({ encrypted_key: value.encrypted_key, encryption_iv: value.encryption_iv, encryption_tag: value.encryption_tag })
  } catch (error) {
    console.error(`[Stripe] ${code}: the active ${mode} configuration cannot be decrypted (${error instanceof Error ? error.message : 'unknown error'}). ` +
      'Enter the key again in Settings → Payments; until then STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET are used if set.')
    return null
  }
}

const webhookSecretOf = (config: StripeConfiguration): Encrypted => ({
  encrypted_key: config.webhook_signing_secret_enc ?? null,
  encryption_iv: config.webhook_signing_iv ?? null,
  encryption_tag: config.webhook_signing_tag ?? null,
})

export async function getDecryptedStripeKeyInternal(mode: StripeMode, onReadError?: () => void): Promise<string | null> {
  const config = await readActiveStripeConfig(mode, onReadError)
  if (!config || config.encryption_iv === ENV_CONFIG_SENTINEL) return null
  return decryptOrNull(config, STRIPE_DB_KEY_UNREADABLE, mode)
}

/**
 * Webhook signing secret of the running mode's active configuration. Each mode has its own row (and
 * its own Stripe account), so the secret is never taken from the other mode's row.
 */
export async function getDecryptedWebhookSecretInternal(mode: StripeMode): Promise<string | null> {
  const config = await readActiveStripeConfig(mode)
  if (!config || !await webhookSecretUsable(config)) return null
  return decryptOrNull(webhookSecretOf(config), STRIPE_DB_WEBHOOK_SECRET_UNREADABLE, mode)
}

export interface StripeConfigReadability {
  /** The mode has an active row holding a stored key (not the env-key sentinel). */
  configured: boolean
  /** That key decrypts with the current APP_ENCRYPTION_KEY. */
  keyReadable: boolean
  /** No stored webhook secret, or it decrypts. */
  webhookSecretReadable: boolean
}

/**
 * Whether the mode's active configuration can still be decrypted. Shown in Settings (a stored key that
 * cannot be decrypted is replaced by STRIPE_SECRET_KEY without it) and used when a new key replaces the
 * row: a webhook secret nobody can decrypt is not carried over.
 */
export async function getStripeConfigReadability(mode: StripeMode): Promise<StripeConfigReadability> {
  const config = await readActiveStripeConfig(mode)
  if (!config) return { configured: false, keyReadable: false, webhookSecretReadable: true }
  const configured = config.encryption_iv !== ENV_CONFIG_SENTINEL
  const secret = webhookSecretOf(config)
  return {
    configured,
    keyReadable: configured && (await decryptOrNull(config, STRIPE_DB_KEY_UNREADABLE, mode)) !== null,
    webhookSecretReadable: !secret.encrypted_key ||
      (await decryptOrNull(secret, STRIPE_DB_WEBHOOK_SECRET_UNREADABLE, mode)) !== null,
  }
}

export interface StripeWebhookSecretStatus {
  envConfigured: boolean
  dbPresent: boolean
  dbDecryptable: boolean
}

/**
 * Cheap status snapshot of the Stripe webhook secret across env + DB. Does
 * not return the secret itself — only flags. Lets the security audit tell
 * the difference between "not configured anywhere" (payments silently
 * fail) and "DB has it but APP_ENCRYPTION_KEY no longer decrypts it"
 * (worst case: payments silently fail after a key rotation).
 */
export async function getStripeWebhookSecretStatus(mode: StripeMode): Promise<StripeWebhookSecretStatus> {
  const envConfigured = Boolean(process.env.STRIPE_WEBHOOK_SECRET)
  // Bound the DB lookup — security-audit calls this on every run and we never
  // want a slow / unreachable Supabase to hang the audit. Treat a hang the
  // same as "DB unreachable from this check" → fall back to env-only signal.
  const dbTimeout = new Promise<void>((resolve) => setTimeout(resolve, 2500))
  try {
    const data = await Promise.race([readActiveStripeConfig(mode), dbTimeout.then(() => null)])

    const dbPresent = Boolean(
      data?.webhook_signing_secret_enc && data?.webhook_signing_iv && data?.webhook_signing_tag && await webhookSecretUsable(data),
    )
    if (!dbPresent) return { envConfigured, dbPresent: false, dbDecryptable: false }

    try {
      const decrypted = await decryptSecret({
        encrypted_key: data!.webhook_signing_secret_enc as string,
        encryption_iv: data!.webhook_signing_iv as string,
        encryption_tag: data!.webhook_signing_tag as string,
      })
      return { envConfigured, dbPresent: true, dbDecryptable: Boolean(decrypted) }
    } catch {
      return { envConfigured, dbPresent: true, dbDecryptable: false }
    }
  } catch {
    return { envConfigured, dbPresent: false, dbDecryptable: false }
  }
}
