/**
 * A saved restricted key is trusted only when it was verified against the current
 * permission registry; secret keys have every permission and never need a recheck.
 *
 * @see src/lib/stripe/key-permissions.ts (STRIPE_KEY_PERMISSIONS_VERSION, needsStripeKeyRecheck)
 */

import { describe, expect, it } from 'vitest'
import {
  STRIPE_KEY_PERMISSIONS,
  STRIPE_KEY_PERMISSIONS_VERSION,
  needsStripeKeyRecheck,
  stripeKeyPermissionsVersion,
} from '@/lib/stripe/key-permissions'

const saved = (over: Partial<Parameters<typeof needsStripeKeyRecheck>[0]>) => ({
  key_prefix: 'rk_live_',
  permissions_verified: true,
  permissions_registry_version: STRIPE_KEY_PERMISSIONS_VERSION,
  ...over,
})

describe('needsStripeKeyRecheck', () => {
  it('asks to recheck a restricted key verified before the current registry', () => {
    expect(needsStripeKeyRecheck(saved({ permissions_registry_version: null }))).toBe(true)
    expect(needsStripeKeyRecheck(saved({ permissions_registry_version: 'older' }))).toBe(true)
  })

  it('asks to recheck a restricted key whose last check found missing permissions', () => {
    expect(needsStripeKeyRecheck(saved({ permissions_verified: false }))).toBe(true)
  })

  it('trusts a restricted key verified against the current registry', () => {
    expect(needsStripeKeyRecheck(saved({}))).toBe(false)
  })

  it('never asks about secret keys', () => {
    expect(needsStripeKeyRecheck(saved({ key_prefix: 'sk_live_', permissions_registry_version: null }))).toBe(false)
    expect(needsStripeKeyRecheck(saved({ key_prefix: 'sk_test_', permissions_verified: false }))).toBe(false)
  })
})

describe('stripeKeyPermissionsVersion', () => {
  it('changes whenever what the seller grants changes', () => {
    const base = stripeKeyPermissionsVersion(STRIPE_KEY_PERMISSIONS)
    expect(base).toBe(STRIPE_KEY_PERMISSIONS_VERSION)
    const downgraded = STRIPE_KEY_PERMISSIONS.map(p => (p.id === 'disputes' ? { ...p, access: 'write' as const } : p))
    const promoted = STRIPE_KEY_PERMISSIONS.map(p => (p.id === 'tax_settings' ? { ...p, level: 'required' as const } : p))
    const added = [...STRIPE_KEY_PERMISSIONS, { ...STRIPE_KEY_PERMISSIONS[0], id: 'coupons', stripePermission: 'coupon' }]
    for (const changed of [downgraded, promoted, added]) expect(stripeKeyPermissionsVersion(changed)).not.toBe(base)
    expect(stripeKeyPermissionsVersion([...STRIPE_KEY_PERMISSIONS].reverse())).toBe(base)
  })
})
