/**
 * The docs table of Stripe restricted-key permissions (EN + PL configuration page)
 * is generated from the registry and its i18n labels. Refresh after a registry change:
 * UPDATE_STRIPE_PERMISSION_DOCS=1 bunx vitest run tests/unit/docs/stripe-key-permissions-docs.test.ts
 *
 * @see src/lib/stripe/key-permissions.ts
 */

import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SELLER_STRIPE_KEY_PERMISSIONS } from '@/lib/stripe/key-permissions'
import en from '@/messages/en.json'
import pl from '@/messages/pl.json'

const DOCS = path.resolve(__dirname, '../../../../docs-site/src/content/docs')
const START = '<!-- stripe-key-permissions:start (generated from admin-panel/src/lib/stripe/key-permissions.ts) -->'
const END = '<!-- stripe-key-permissions:end -->'

const PAGES = [
  { file: 'configuration.md', messages: en, header: '| Stripe Dashboard resource | Access | API permission | Level | Used for |' },
  { file: 'pl/configuration.md', messages: pl, header: '| Zasób w panelu Stripe | Dostęp | Uprawnienie API | Poziom | Do czego |' },
]

function table(messages: typeof en, header: string): string {
  const kp = messages.stripe.keyPermissions
  const rows = SELLER_STRIPE_KEY_PERMISSIONS.map(p =>
    `| ${p.dashboardName} | ${kp.access[p.access]} | \`${p.stripePermission}_${p.access}\` | ${kp.level[p.level]} | ${kp.features[p.id as keyof typeof kp.features]} |`
  )
  return [START, header, '| --- | --- | --- | --- | --- |', ...rows, END].join('\n')
}

describe('Stripe key permission docs', () => {
  for (const page of PAGES) {
    it(`${page.file} lists exactly the registry permissions`, () => {
      const file = path.join(DOCS, page.file)
      const text = readFileSync(file, 'utf8')
      const from = text.indexOf(START)
      const to = text.indexOf(END)
      expect(from, `${page.file} has no generated permissions table`).toBeGreaterThanOrEqual(0)
      const current = text.slice(from, to + END.length)
      const expected = table(page.messages, page.header)
      if (process.env.UPDATE_STRIPE_PERMISSION_DOCS && current !== expected) {
        writeFileSync(file, text.slice(0, from) + expected + text.slice(to + END.length))
        return
      }
      expect(current).toBe(expected)
    })
  }
})
