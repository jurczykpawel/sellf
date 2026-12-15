'use client'

/**
 * Names Stripe key permissions from a check: missing ones (Stripe refused the read probe)
 * or unchecked ones (Stripe did not answer; checking again may succeed). Shared by the
 * setup wizard (Step4EnterKey) and Settings → Payments (StripeSettings).
 *
 * @see src/lib/actions/stripe-config.ts (probeStripeKeyPermissions)
 */

import { useTranslations } from 'next-intl'
import { HelpCircle, XCircle } from 'lucide-react'
import type { PermissionStatus } from '@/types/stripe-config'

export function PermissionStatusList({ permissions }: { permissions: readonly PermissionStatus[] }) {
  const tp = useTranslations('stripe.keyPermissions')
  return (
    <ul className="space-y-2">
      {permissions.map(perm => (
        <li key={perm.id} className="flex flex-wrap items-center gap-2 text-sm text-sf-body">
          {perm.checkFailed ? (
            <HelpCircle className="w-4 h-4 text-sf-warning flex-shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 text-sf-danger flex-shrink-0" />
          )}
          <span>
            {perm.resource} — {tp(`access.${perm.operation}`)}
          </span>
          <span className="text-xs text-sf-muted font-mono">
            {tp('apiPermission', { name: `${perm.stripePermission}_${perm.operation}` })}
          </span>
        </li>
      ))}
    </ul>
  )
}
