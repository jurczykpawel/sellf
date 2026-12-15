/**
 * Every Stripe SDK call in src/ must be covered by the restricted-key registry.
 *
 * The scan finds `<anything>.<resource>[.<sub>].<method>(` where the resource path and
 * method exist on a real Stripe client (so `client.checkout.sessions.expire` and
 * `input.stripe.products.create` count, whatever the variable is called). Methods named
 * retrieve*, list* or search are reads (HTTP GET); every other method is a write
 * (POST/DELETE) — https://docs.stripe.com/keys/restricted-api-keys "Audit request logs".
 *
 * @see src/lib/stripe/key-permissions.ts
 */

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Stripe from 'stripe'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { STRIPE_KEY_PERMISSIONS } from '@/lib/stripe/key-permissions'
import type { StripeKeyAccess, StripeKeyPermission } from '@/lib/stripe/key-permissions'

const SRC = path.resolve(__dirname, '../../../../src')

interface StripeCall {
  resource: string
  method: string
  access: StripeKeyAccess
  at: string
}

// ===== SDK SHAPE =====

function sdkMethods(): Map<string, Set<string>> {
  const client = new Stripe('sk_test_registry_scan') as unknown as Record<string, unknown>
  const isResource = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && 'basePath' in v && typeof (v as { _makeRequest?: unknown })._makeRequest === 'function'
  const methodsOf = (v: Record<string, unknown>) => {
    const names = new Set<string>()
    for (let p = Object.getPrototypeOf(v); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
      for (const k of Object.getOwnPropertyNames(p)) {
        if (typeof v[k] === 'function' && !k.startsWith('_') && k !== 'constructor' && k !== 'initialize') names.add(k)
      }
    }
    return names
  }
  const out = new Map<string, Set<string>>()
  for (const [name, value] of Object.entries(client)) {
    if (isResource(value)) out.set(name, methodsOf(value))
    else if (value && typeof value === 'object' && !name.startsWith('_')) {
      for (const [sub, inner] of Object.entries(value as Record<string, unknown>)) {
        if (isResource(inner)) out.set(`${name}.${sub}`, methodsOf(inner))
      }
    }
  }
  return out
}

const accessOf = (method: string): StripeKeyAccess => (/^(retrieve|list|search)/.test(method) ? 'read' : 'write')

// ===== SOURCE SCAN =====

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [full] : []
  })
}

function scanStripeCalls(): StripeCall[] {
  const sdk = sdkMethods()
  const calls: StripeCall[] = []
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8')
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const names: string[] = []
        let e: ts.Expression = node.expression
        while (ts.isPropertyAccessExpression(e)) {
          names.unshift(e.name.text)
          e = e.expression
        }
        if (ts.isIdentifier(e)) names.unshift(e.text)
        const method = names[names.length - 1]
        const candidates = [names.slice(-3, -1).join('.'), names[names.length - 2]]
        const resource = names.length >= 2 ? candidates.find(r => sdk.get(r)?.has(method)) : undefined
        if (resource) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart())
          calls.push({ resource, method, access: accessOf(method), at: `${path.relative(SRC, file)}:${line + 1}` })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return calls
}

// ===== COVERAGE =====

function uncoveredCalls(calls: StripeCall[], registry: readonly StripeKeyPermission[]): string[] {
  return calls.flatMap(call => {
    const entry = registry.find(p => p.sdkResources.includes(call.resource))
    if (!entry) return [`${call.resource}.${call.method} (${call.access}) — no registry entry — ${call.at}`]
    if (call.access === 'write' && entry.access === 'read') {
      return [`${call.resource}.${call.method} (write) — registry grants ${entry.id}: read — ${call.at}`]
    }
    return []
  })
}

/** Registry entries broader than the code needs (least privilege). */
function unusedGrants(calls: StripeCall[], registry: readonly StripeKeyPermission[]): string[] {
  return registry.flatMap(entry => {
    const own = calls.filter(c => entry.sdkResources.includes(c.resource))
    if (own.length === 0) return [`${entry.id}: no Stripe call uses it`]
    if (entry.access === 'write' && !own.some(c => c.access === 'write')) return [`${entry.id}: write granted, code only reads`]
    return []
  })
}

describe('Stripe restricted-key permission registry', () => {
  const calls = scanStripeCalls()

  it('finds Stripe calls through any receiver name', () => {
    const where = (r: string, m: string) => calls.filter(c => c.resource === r && c.method === m).map(c => c.at)
    expect(where('checkout.sessions', 'expire').join(' ')).toContain('payment-attempt-sessions.ts')
    expect(where('products', 'create').join(' ')).toContain('ensure-product.ts')
    expect(calls.length).toBeGreaterThan(50)
  })

  it('grants every permission the code needs', () => {
    expect(uncoveredCalls(calls, STRIPE_KEY_PERMISSIONS)).toEqual([])
  })

  it('grants nothing the code does not use', () => {
    expect(unusedGrants(calls, STRIPE_KEY_PERMISSIONS)).toEqual([])
  })

  it('goes red when an entry is removed or downgraded', () => {
    const withoutDisputes = STRIPE_KEY_PERMISSIONS.filter(p => p.id !== 'disputes')
    expect(uncoveredCalls(calls, withoutDisputes).some(l => l.startsWith('disputes.'))).toBe(true)
    const intentsRead = STRIPE_KEY_PERMISSIONS.map(p => (p.id === 'payment_intents' ? { ...p, access: 'read' as const } : p))
    expect(uncoveredCalls(calls, intentsRead).some(l => l.startsWith('paymentIntents.update'))).toBe(true)
  })

  it('maps each SDK resource to one entry and probes every seller-visible entry read-only', () => {
    const resources = STRIPE_KEY_PERMISSIONS.flatMap(p => p.sdkResources)
    expect(new Set(resources).size).toBe(resources.length)
    for (const p of STRIPE_KEY_PERMISSIONS.filter(e => e.shownToSeller)) {
      expect(p.readProbe, p.id).toBeTypeOf('function')
    }
  })
})
