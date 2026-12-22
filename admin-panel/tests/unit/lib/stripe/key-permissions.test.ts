/**
 * Every Stripe SDK call in src/ must be covered by the restricted-key registry.
 *
 * The scan finds `<anything>.<resource>[.<sub>].<method>(` where the resource path and
 * method exist on a real Stripe client (so `client.checkout.sessions.expire` and
 * `input.stripe.products.create` count, whatever the variable is called). Methods named
 * retrieve*, list* or search are reads (HTTP GET); every other method is a write
 * (POST/DELETE) — https://docs.stripe.com/keys/restricted-api-keys "Audit request logs".
 * Any other use of a Stripe-typed value (alias, element access, destructuring, rawRequest,
 * .bind) is reported as unrecognised, so the registry check cannot be bypassed silently.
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

interface ScanResult {
  calls: StripeCall[]
  /** Uses of the Stripe client the scan cannot attribute to a resource and method. */
  unrecognised: string[]
}

const TSCONFIG = path.resolve(SRC, '../tsconfig.json')

function compilerOptions(): ts.CompilerOptions {
  const { config } = ts.readConfigFile(TSCONFIG, ts.sys.readFile)
  return { ...ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(TSCONFIG)).options, noEmit: true, incremental: false }
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [full] : []
  })
}

type SurfaceKind = 'client' | 'namespace' | 'resource'

/**
 * Scans `files` of `program` in two ways:
 * - syntax: `<anything>.<resource>[.<sub>].<method>(` where the path exists on a real Stripe client
 *   (finds calls through untyped receivers such as `input.stripe`);
 * - types: every expression typed as the Stripe client, a namespace (`stripe.checkout`) or a
 *   resource must form `<client>.<resource>[.<sub>].<method>(`; anything else (alias, element
 *   access, destructuring, `rawRequest`, `.bind`, passing a resource around) is unrecognised, so
 *   a call the registry check cannot see makes the test red instead of passing silently.
 */
function scanProgram(program: ts.Program, files: readonly string[]): ScanResult {
  const sdk = sdkMethods()
  const methodNames = new Set([...sdk.values()].flatMap(m => [...m]))
  const surfaceNames = new Set(['rawRequest', ...[...sdk.keys()].flatMap(k => k.split('.'))])
  const checker = program.getTypeChecker()
  const calls = new Map<string, StripeCall>()
  const unrecognised: string[] = []

  const kindOf = (node: ts.Node): SurfaceKind | null => {
    const type = checker.getTypeAtLocation(node)
    const symbol = type.getSymbol() ?? type.aliasSymbol
    const fromStripe = symbol?.declarations?.some(d => d.getSourceFile().fileName.includes('/node_modules/stripe/'))
    if (!symbol || !fromStripe) return null
    if (type.getProperty('rawRequest')) return 'client'
    if (/.Resource$/.test(symbol.getName())) return 'resource'
    const hasResource = type.getProperties().some(p => {
      const name = checker.getTypeOfSymbol(p).getSymbol()?.getName() ?? ''
      return /.Resource$/.test(name)
    })
    return hasResource ? 'namespace' : null
  }

  for (const file of files) {
    const sf = program.getSourceFile(file)
    if (!sf) throw new Error(`not in program: ${file}`)
    const at = (node: ts.Node) => `${path.relative(SRC, file)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
    const record = (resource: string, method: string, node: ts.Node) => {
      const call = { resource, method, access: accessOf(method), at: at(node) }
      calls.set(`${call.at} ${resource}.${method}`, call)
    }
    const reject = (node: ts.Node, why: string) => unrecognised.push(`${why}: ${node.getText(sf).slice(0, 80)} — ${at(node)}`)
    const consumedByPropertyAccess = (node: ts.Node) =>
      ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node

    const visit = (node: ts.Node) => {
      // syntax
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
        if (resource) record(resource, method, node)
      }

      // types
      if (ts.isElementAccessExpression(node) && kindOf(node.expression)) {
        reject(node, 'element access on the Stripe client')
      } else if (ts.isObjectBindingPattern(node) && kindOf(node)) {
        reject(node, 'destructured Stripe client')
      } else if (ts.isPropertyAccessExpression(node) && (surfaceNames.has(node.name.text) || methodNames.has(node.name.text))) {
        const receiver = kindOf(node.expression)
        const name = node.name.text
        if (receiver === 'client' && name === 'rawRequest') {
          reject(node, 'rawRequest bypasses the registry')
        } else if ((receiver === 'client' || receiver === 'namespace') && kindOf(node)) {
          // `stripe.disputes` / `stripe.checkout` / `stripe.checkout.sessions`: must continue the chain
          if (!consumedByPropertyAccess(node)) reject(node, 'Stripe resource used other than by a method call')
        } else if (receiver === 'resource') {
          const r = node.expression
          const direct =
            ts.isPropertyAccessExpression(r) &&
            (kindOf(r.expression) === 'client' ||
              (ts.isPropertyAccessExpression(r.expression) && kindOf(r.expression) === 'namespace' && kindOf(r.expression.expression) === 'client'))
          const called = ts.isCallExpression(node.parent) && node.parent.expression === node
          if (!direct) reject(node, 'Stripe resource reached through an alias')
          else if (!called) reject(node, 'Stripe method referenced, not called')
          else {
            const resource = ts.isPropertyAccessExpression(r.expression) && kindOf(r.expression) === 'namespace'
              ? `${r.expression.name.text}.${r.name.text}`
              : r.name.text
            if (sdk.get(resource)?.has(name)) record(resource, name, node.parent)
            else reject(node, 'unknown Stripe resource method')
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return { calls: [...calls.values()], unrecognised }
}

function scanSource(): ScanResult {
  const files = sourceFiles(SRC)
  return scanProgram(ts.createProgram(files, compilerOptions()), files)
}

const FIXTURE = path.join(SRC, '__key_permissions_fixture__.ts')

/** Scans one in-memory file `import type Stripe from 'stripe'; async function m(stripe: Stripe) { body }`. */
function scanFixture(body: string): ScanResult {
  const text = `import type Stripe from 'stripe'\nexport async function m(stripe: Stripe) {\n  ${body}\n}\n`
  const options = compilerOptions()
  const host = ts.createCompilerHost(options)
  const { getSourceFile, fileExists, readFile } = host
  host.fileExists = f => f === FIXTURE || fileExists(f)
  host.readFile = f => (f === FIXTURE ? text : readFile(f))
  host.getSourceFile = (f, lang, ...rest) =>
    f === FIXTURE ? ts.createSourceFile(f, text, lang, true) : getSourceFile(f, lang, ...rest)
  return scanProgram(ts.createProgram([FIXTURE], options, host), [FIXTURE])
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

// ===== UNRECOGNISED USES (fixture) =====

/** Each fixture body uses the Stripe client in a shape the call scan cannot attribute to a resource. */
const UNRECOGNISED_FIXTURES: Record<string, string> = {
  alias: 'const d = stripe.disputes; await d.update("dp_1", {})',
  element: 'await stripe["disputes"].update("dp_1", {})',
  rawRequest: 'await stripe.rawRequest("POST", "/v1/disputes/dp_1/close", {})',
  bind: 'const close = stripe.disputes.close.bind(stripe.disputes); await close("dp_1")',
  destructure: 'const { disputes } = stripe; await disputes.update("dp_1", {})',
  resourceParam: 'const close = async (r: Stripe["disputes"]) => r.close("dp_1"); await close(stripe.disputes)',
  namespaceAlias: 'const c = stripe.checkout; await c.sessions.expire("cs_1")',
}

describe('Stripe restricted-key permission registry', () => {
  const { calls, unrecognised } = scanSource()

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

  it('reports every Stripe client use it cannot attribute', () => {
    for (const [name, body] of Object.entries(UNRECOGNISED_FIXTURES)) {
      expect(scanFixture(body).unrecognised, name).not.toEqual([])
    }
    expect(scanFixture('await stripe.checkout.sessions.expire("cs_1"); await stripe.disputes.close("dp_1")')).toMatchObject({
      unrecognised: [],
      calls: [
        { resource: 'checkout.sessions', method: 'expire', access: 'write' },
        { resource: 'disputes', method: 'close', access: 'write' },
      ],
    })
  })

  it('uses the Stripe client in src/ only as <client>.<resource>[.<sub>].<method>(', () => {
    expect(unrecognised).toEqual([])
  })

  it('maps each SDK resource to one entry and probes every seller-visible entry read-only', () => {
    const resources = STRIPE_KEY_PERMISSIONS.flatMap(p => p.sdkResources)
    expect(new Set(resources).size).toBe(resources.length)
    for (const p of STRIPE_KEY_PERMISSIONS.filter(e => e.shownToSeller)) {
      expect(p.readProbe, p.id).toBeTypeOf('function')
    }
  })
})
