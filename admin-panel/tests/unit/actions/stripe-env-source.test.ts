/**
 * A shop with its Stripe key in the environment sees the same webhook and restricted-key state
 * as a shop with a stored key.
 *
 * @see src/lib/actions/stripe-config.ts (getWebhookRegistrationInfo, getStripeKeySource, recheckStripeKeyPermissions)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STRIPE_KEY_PERMISSIONS, STRIPE_KEY_PERMISSIONS_VERSION } from '@/lib/stripe/key-permissions'

const SENTINEL = 'env_config_sentinel'
const ENV_KEY = 'rk_test_51Abcdefghijklmnopqrstuvwxyz1234'
const URL = 'https://shop.test/api/webhooks/stripe'
const state = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  dbKey: null as string | null,
  endpoints: [] as { id: string; url: string; status: string }[],
  listFails: false,
  clientOptions: undefined as Record<string, unknown> | undefined,
  rpc: vi.fn(async () => ({ data: {}, error: null })),
}))

vi.mock('stripe', async () => {
  const actual = await vi.importActual<typeof import('stripe')>('stripe')
  const resource = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_t, prop: string) => resource(`${path}.${prop}`),
      apply: async () => {
        if (path === 'webhookEndpoints.list' && state.listFails) throw new Error('denied')
        return { data: path === 'webhookEndpoints.list' ? state.endpoints : [] }
      },
    })
  class FakeStripe {
    static errors = actual.default.errors
    constructor(_key: string, options?: Record<string, unknown>) {
      state.clientOptions = options
      return new Proxy({}, { get: (_t, prop: string) => resource(prop) })
    }
  }
  return { ...actual, default: FakeStripe }
})
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } }, error: null }) } })),
}))
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: vi.fn(async () => undefined) }))
vi.mock('@/lib/actions/admin-auth', () => ({
  withAdminAuth: (fn: (ctx: { user: { id: string } }) => unknown) => fn({ user: { id: 'admin-1' } }),
}))
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, RATE_LIMITS: { STRIPE_KEY_RECHECK: {} } }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: state.row, error: null }) }
      return query
    },
    rpc: state.rpc,
  }),
}))
vi.mock('@/lib/stripe/internal-config', () => ({
  ENV_CONFIG_SENTINEL: 'env_config_sentinel',
  getDecryptedStripeKeyInternal: async () => state.dbKey,
  getStripeConfigReadability: async () => ({ configured: state.dbKey !== null, keyReadable: state.dbKey !== null, webhookSecretReadable: true }),
}))

import { getStripeKeySource, getWebhookRegistrationInfo, recheckStripeKeyPermissions } from '@/lib/actions/stripe-config'

const writes = STRIPE_KEY_PERMISSIONS.map(p => p.id)
const envRow = (extra: Record<string, unknown> = {}) => ({
  id: 'row-1', encryption_iv: SENTINEL, key_prefix: 'rk_test_', key_last_4: '1234',
  permissions_verified: true, permissions_registry_version: STRIPE_KEY_PERMISSIONS_VERSION, webhook_endpoint_id: null, ...extra,
})

beforeEach(() => {
  Object.assign(state, { row: null, dbKey: null, endpoints: [], listFails: false, clientOptions: undefined })
  state.rpc.mockClear()
  vi.stubEnv('STRIPE_SECRET_KEY', ENV_KEY)
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_x')
  vi.stubEnv('SITE_URL', 'https://shop.test')
})
afterEach(() => vi.unstubAllEnvs())

describe('webhook state with an env key', () => {
  it('reads an endpoint registered outside the panel from Stripe', async () => {
    state.endpoints = [{ id: 'we_env', url: URL, status: 'enabled' }]
    expect(await getWebhookRegistrationInfo()).toEqual({ status: 'registered', endpointId: 'we_env' })
  })
  it.each([
    ['no endpoint for this shop', [{ id: 'we_other', url: 'https://other.test/api/webhooks/stripe', status: 'enabled' }], 'whsec_x'],
    ['a disabled endpoint', [{ id: 'we_off', url: URL, status: 'disabled' }], 'whsec_x'],
    ['no signing secret to verify events with', [{ id: 'we_env', url: URL, status: 'enabled' }], ''],
  ])('is not registered with %s', async (_name, endpoints, secret) => {
    state.endpoints = endpoints
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', secret)
    expect(await getWebhookRegistrationInfo()).toEqual({ status: 'not_registered', endpointId: null })
  })
  it('gives up on a hanging Stripe after the 15 s the rest of the panel uses', async () => {
    await getWebhookRegistrationInfo()
    expect(state.clientOptions).toMatchObject({ timeout: 15_000, maxNetworkRetries: 0 })
  })
  it('says unknown when Stripe cannot be asked', async () => {
    state.listFails = true
    expect(await getWebhookRegistrationInfo()).toEqual({ status: 'unknown', endpointId: null })
  })
  it('uses the stored registration without asking Stripe', async () => {
    state.listFails = true
    state.row = envRow({ webhook_endpoint_id: 'we_panel' })
    expect(await getWebhookRegistrationInfo()).toEqual({ status: 'registered', endpointId: 'we_panel' })
  })
  it('a stored key without a registration stays not registered', async () => {
    state.dbKey = ENV_KEY
    state.endpoints = [{ id: 'we_env', url: URL, status: 'enabled' }]
    expect(await getWebhookRegistrationInfo()).toEqual({ status: 'not_registered', endpointId: null })
  })
})

describe('restricted env key permissions', () => {
  const envKeyState = async () => (await getStripeKeySource()).envKey

  it('needs a check until one was stored for this key', async () => {
    expect(await envKeyState()).toEqual({ restricted: true, needsCheck: true })
    state.row = envRow()
    expect(await envKeyState()).toEqual({ restricted: true, needsCheck: false })
    state.row = envRow({ key_last_4: '9999' })
    expect(await envKeyState()).toEqual({ restricted: true, needsCheck: true })
  })
  it('stores the check through the audited RPC, keeping the registered webhook', async () => {
    state.row = envRow({ permissions_verified: false, webhook_endpoint_id: 'we_panel' })
    expect(await recheckStripeKeyPermissions('env', writes)).toMatchObject({ success: true, data: { allGranted: true } })
    expect(state.rpc).toHaveBeenCalledWith('replace_stripe_configuration', expect.objectContaining({
      p_mode: 'test', p_encryption_iv: SENTINEL, p_key_prefix: 'rk_test_', p_key_last_4: '1234',
      p_permissions_verified: true, p_seen_endpoint_id: 'we_panel', p_performed_by: 'admin-1',
    }))
  })
  it('never replaces a stored key row with the env marker', async () => {
    state.row = envRow({ encryption_iv: 'real-iv' })
    expect(await recheckStripeKeyPermissions('env', writes)).toMatchObject({ success: false })
    expect(state.rpc).not.toHaveBeenCalled()
  })
})
