/**
 * Key validation checks every registry permission with read-only calls and names
 * the missing one; it never calls a Stripe method that creates or changes objects.
 *
 * @see src/lib/actions/stripe-config.ts (verifyStripeKeyPermissions)
 * @see src/lib/stripe/key-permissions.ts
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  calls: [] as string[],
  denied: new Set<string>(),
  flaky: new Set<string>(),
  rateLimited: false,
  revoked: false,
  row: null as Record<string, unknown> | null,
  updates: [] as { values: Record<string, unknown>; id: unknown }[],
}))

vi.mock('stripe', async () => {
  const actual = await vi.importActual<typeof import('stripe')>('stripe')
  const RealStripe = actual.default
  const resource = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_t, prop: string) => resource(`${path}.${prop}`),
      apply: async () => {
        state.calls.push(path)
        const resourcePath = path.slice(0, path.lastIndexOf('.'))
        if (state.denied.has(resourcePath)) {
          throw new RealStripe.errors.StripePermissionError({ type: 'invalid_request_error', message: 'denied' })
        }
        if (state.revoked) {
          throw new RealStripe.errors.StripeAuthenticationError({ type: 'invalid_request_error', message: 'Expired API Key provided: rk_live_***yyyy' })
        }
        if (state.flaky.has(resourcePath)) {
          throw new RealStripe.errors.StripeRateLimitError({ type: 'invalid_request_error', message: 'slow down' })
        }
        return { data: [] }
      },
    })
  class FakeStripe {
    static errors = RealStripe.errors
    constructor() {
      return new Proxy({}, { get: (_t, prop: string) => resource(prop) })
    }
  }
  return { ...actual, default: FakeStripe }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin-1' } }, error: null }) },
  })),
}))
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: vi.fn(async () => undefined) }))
const { dataClient } = vi.hoisted(() => ({ dataClient: {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.row, error: null }) }) }),
      }),
      update: (values: Record<string, unknown>) => ({
        eq: async (_col: string, id: unknown) => {
          state.updates.push({ values, id })
          return { error: null }
        },
      }),
    }),
  } }))
// recheckStripeKeyPermissions takes the service-role client from createAdminClient after withAdminAuth
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => dataClient }))
vi.mock('@/lib/actions/admin-auth', () => {
  const ctx = { user: { id: 'admin-1' }, supabase: {}, role: 'platform_admin', dataClient }
  return {
    withAdminAuth: async (fn: (c: typeof ctx) => unknown) => fn(ctx),
    withAdminClient: async (fn: (c: typeof ctx) => unknown) => fn(ctx),
  }
})
vi.mock('@/lib/services/secret-encryption', () => ({
  encryptSecret: vi.fn(),
  decryptSecret: vi.fn(async () => 'rk_live_' + 'y'.repeat(40)),
}))
vi.mock('@/lib/rate-limiting', async () => ({
  ...(await vi.importActual<typeof import('@/lib/rate-limiting')>('@/lib/rate-limiting')),
  checkRateLimit: vi.fn(async () => !state.rateLimited),
}))

import { recheckStripeKeyPermissions, verifyStripeKeyPermissions } from '@/lib/actions/stripe-config'
import {
  SELLER_STRIPE_KEY_PERMISSIONS,
  STRIPE_KEY_PERMISSIONS_VERSION,
  WRITE_PERMISSIONS_TO_CONFIRM,
  needsStripeKeyRecheck,
} from '@/lib/stripe/key-permissions'

/** The seller's confirmation of every Write permission the current registry requires. */
const ALL_WRITES = WRITE_PERMISSIONS_TO_CONFIRM.filter(p => p.level === 'required').map(p => p.id)

const CONFIG_ID = '11111111-1111-4111-8111-111111111111'
const savedRow = (over: Record<string, unknown> = {}) => ({
  id: CONFIG_ID,
  key_prefix: 'rk_live_',
  encrypted_key: 'enc',
  encryption_iv: 'iv',
  encryption_tag: 'tag',
  ...over,
})

describe('verifyStripeKeyPermissions', () => {
  beforeEach(() => {
    state.calls = []
    state.denied = new Set()
    state.flaky = new Set()
  })

  it('checks every seller-visible permission using read calls only', async () => {
    const result = await verifyStripeKeyPermissions('rk_test_' + 'x'.repeat(40), ALL_WRITES)
    expect(result.data?.allGranted).toBe(true)
    expect(result.data?.permissions.map(p => p.id).sort()).toEqual(SELLER_STRIPE_KEY_PERMISSIONS.map(p => p.id).sort())
    expect(state.calls.length).toBe(SELLER_STRIPE_KEY_PERMISSIONS.length)
    for (const call of state.calls) expect(call).toMatch(/\.(list|retrieve)$/)
  })

  it('names a missing required permission and fails validation', async () => {
    state.denied.add('disputes')
    const result = await verifyStripeKeyPermissions('rk_test_' + 'x'.repeat(40))
    expect(result.data?.allGranted).toBe(false)
    expect(result.data?.missingPermissions).toHaveLength(1)
    expect(result.data?.missingPermissions[0]).toMatchObject({ id: 'disputes', resource: 'Payment Disputes' })
    expect(result.data?.missingPermissions[0].errorMessage).toContain('dispute_read')
  })

  it('reports a missing recommended permission without failing validation', async () => {
    state.denied.add('webhookEndpoints')
    const result = await verifyStripeKeyPermissions('rk_test_' + 'x'.repeat(40), ALL_WRITES)
    expect(result.data?.allGranted).toBe(true)
    const webhook = result.data?.permissions.find(p => p.id === 'webhook_endpoints')
    expect(webhook).toMatchObject({ verified: false, required: false })
    expect(webhook?.errorMessage).toContain('webhook_read')
  })

  it('reports a check Stripe could not answer separately from a missing permission', async () => {
    state.flaky.add('disputes')
    const result = await verifyStripeKeyPermissions('rk_test_' + 'x'.repeat(40))
    expect(result.data?.allGranted).toBe(false)
    expect(result.data?.missingPermissions).toEqual([])
    expect(result.data?.uncheckedPermissions).toMatchObject([{ id: 'disputes', checkFailed: true, verified: false }])
  })

  it('does not grant a restricted key whose Write permissions the seller has not confirmed', async () => {
    const partly = ALL_WRITES.filter(id => id !== 'payment_intents')
    const result = await verifyStripeKeyPermissions('rk_test_' + 'x'.repeat(40), [...partly, 'unknown_id'])
    expect(result.data?.allGranted).toBe(false)
    expect(result.data?.missingPermissions).toEqual([])
    expect(result.data?.unconfirmedWrites).toEqual(['payment_intents'])
  })

  it('needs no Write confirmation for a secret key, which has every permission', async () => {
    const result = await verifyStripeKeyPermissions('sk_test_' + 'x'.repeat(40))
    expect(result.data).toMatchObject({ allGranted: true, unconfirmedWrites: [] })
  })
})

describe('recheckStripeKeyPermissions', () => {
  beforeEach(() => {
    state.calls = []
    state.denied = new Set()
    state.flaky = new Set()
    state.rateLimited = false
    state.row = savedRow()
    state.updates = []
    state.revoked = false
  })

  it('marks a saved key verified against the current registry when every probe passes', async () => {
    const result = await recheckStripeKeyPermissions(CONFIG_ID, ALL_WRITES)
    expect(result).toMatchObject({ success: true, data: { allGranted: true } })
    expect(state.updates).toHaveLength(1)
    expect(state.updates[0].id).toBe(CONFIG_ID)
    expect(state.updates[0].values).toMatchObject({
      permissions_verified: true,
      permissions_registry_version: STRIPE_KEY_PERMISSIONS_VERSION,
    })
    for (const call of state.calls) expect(call).toMatch(/\.(list|retrieve)$/)
  })

  it('names the missing permissions and records the key as not verified', async () => {
    state.denied.add('subscriptions')
    state.denied.add('disputes')
    const result = await recheckStripeKeyPermissions(CONFIG_ID)
    expect(result.data?.allGranted).toBe(false)
    expect(result.data?.missingPermissions.map(p => p.resource).sort()).toEqual(['Payment Disputes', 'Subscriptions'])
    expect(state.updates[0].values).toMatchObject({
      permissions_verified: false,
      permissions_registry_version: STRIPE_KEY_PERMISSIONS_VERSION,
    })
  })

  it('keeps the warning when Read passes but the seller has not confirmed Write (PaymentIntents left on Read)', async () => {
    const before = { key_prefix: 'rk_live_', permissions_verified: true, permissions_registry_version: null }
    expect(needsStripeKeyRecheck(before)).toBe(true)
    const result = await recheckStripeKeyPermissions(CONFIG_ID, [])
    expect(result.data).toMatchObject({ allGranted: false, missingPermissions: [], uncheckedPermissions: [] })
    expect(result.data?.unconfirmedWrites.sort()).toEqual([...ALL_WRITES].sort())
    const after = { ...before, ...state.updates[0].values } as typeof before
    expect(after.permissions_verified).toBe(false)
    expect(needsStripeKeyRecheck(after)).toBe(true)
  })

  it('reports a revoked or expired key once, as rejected, and records it as not verified', async () => {
    state.revoked = true
    const result = await recheckStripeKeyPermissions(CONFIG_ID, ALL_WRITES)
    expect(result.data).toMatchObject({ allGranted: false, keyRejected: true, missingPermissions: [], uncheckedPermissions: [] })
    expect(JSON.stringify(result)).not.toContain('yyyy')
    expect(state.updates).toHaveLength(1)
    expect(state.updates[0].values).toMatchObject({ permissions_verified: false })
  })

  it('changes nothing when Stripe could not answer a probe', async () => {
    state.flaky.add('invoices')
    const result = await recheckStripeKeyPermissions(CONFIG_ID)
    expect(result.data?.allGranted).toBe(false)
    expect(result.data?.uncheckedPermissions.map(p => p.id)).toEqual(['invoices'])
    expect(state.updates).toEqual([])
  })

  it('refuses when rate limited, without calling Stripe', async () => {
    state.rateLimited = true
    const result = await recheckStripeKeyPermissions(CONFIG_ID)
    expect(result).toMatchObject({ success: false, errorCode: 'RATE_LIMITED' })
    expect(state.calls).toEqual([])
  })

  it('refuses an unknown or malformed configuration id', async () => {
    expect(await recheckStripeKeyPermissions('not-a-uuid')).toMatchObject({ success: false, errorCode: 'INVALID_INPUT' })
    state.row = null
    expect(await recheckStripeKeyPermissions(CONFIG_ID)).toMatchObject({ success: false, errorCode: 'NOT_FOUND' })
    expect(state.calls).toEqual([])
  })
})
