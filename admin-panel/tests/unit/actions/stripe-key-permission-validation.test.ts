/**
 * Key validation checks every registry permission with read-only calls and names
 * the missing one; it never calls a Stripe method that creates or changes objects.
 *
 * @see src/lib/actions/stripe-config.ts (verifyStripeKeyPermissions)
 * @see src/lib/stripe/key-permissions.ts
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ calls: [] as string[], denied: new Set<string>() }))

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

import { verifyStripeKeyPermissions } from '@/lib/actions/stripe-config'
import { SELLER_STRIPE_KEY_PERMISSIONS } from '@/lib/stripe/key-permissions'

describe('verifyStripeKeyPermissions', () => {
  beforeEach(() => {
    state.calls = []
    state.denied = new Set()
  })

  it('checks every seller-visible permission using read calls only', async () => {
    const result = await verifyStripeKeyPermissions('rk_test_' + 'x'.repeat(40))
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
    expect(result.data?.missingPermissions[0]).toMatchObject({ id: 'disputes', resource: 'Disputes' })
    expect(result.data?.missingPermissions[0].errorMessage).toContain('dispute_read')
  })

  it('reports a missing recommended permission without failing validation', async () => {
    state.denied.add('webhookEndpoints')
    const result = await verifyStripeKeyPermissions('rk_test_' + 'x'.repeat(40))
    expect(result.data?.allGranted).toBe(true)
    const webhook = result.data?.permissions.find(p => p.id === 'webhook_endpoints')
    expect(webhook).toMatchObject({ verified: false, required: false })
    expect(webhook?.errorMessage).toContain('webhook_read')
  })
})
