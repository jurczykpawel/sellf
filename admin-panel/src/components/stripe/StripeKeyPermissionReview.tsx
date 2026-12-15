'use client'

/**
 * The one view of a Stripe key permission check, shared by the setup wizard (Step4EnterKey)
 * and Settings → Payments (StripeKeyPermissionCheck): a key Stripe refused, missing Read
 * permissions, ones Stripe did not answer for, and — for restricted keys — the Write list the
 * seller confirms. The server verifies a restricted key only with every required Write
 * confirmed (unconfirmedWritePermissions), so both places send the same ticked ids.
 *
 * @see src/lib/actions/stripe-config.ts (checkStripeKeyPermissions)
 * @see src/lib/stripe/key-permissions.ts (WRITE_PERMISSIONS_TO_CONFIRM)
 */

import { useTranslations } from 'next-intl'
import { AlertTriangle, XCircle } from 'lucide-react'
import { PermissionStatusList } from '@/components/stripe/PermissionStatusList'
import { WRITE_PERMISSIONS_TO_CONFIRM } from '@/lib/stripe/key-permissions'
import type { PermissionVerificationResult } from '@/types/stripe-config'

interface StripeKeyPermissionReviewProps {
  /** Restricted key (rk_): show the Write list. Secret keys have every permission. */
  restricted: boolean
  result: PermissionVerificationResult | null | undefined
  confirmedWrites: ReadonlySet<string>
  onToggleWrite: (id: string) => void
}

export function StripeKeyPermissionReview({ restricted, result, confirmedWrites, onToggleWrite }: StripeKeyPermissionReviewProps) {
  const tp = useTranslations('stripe.keyPermissions')
  const readsPassed =
    !!result && !result.keyRejected && result.missingPermissions.length === 0 && result.uncheckedPermissions.length === 0
  const unconfirmedNames = WRITE_PERMISSIONS_TO_CONFIRM.filter(p => result?.unconfirmedWrites.includes(p.id)).map(
    p => p.dashboardName
  )
  const pending = WRITE_PERMISSIONS_TO_CONFIRM.some(p => p.level === 'required' && !confirmedWrites.has(p.id))

  return (
    <div className="space-y-4">
      {result?.keyRejected && (
        <div className="bg-sf-danger-soft border border-sf-danger/20 p-4 flex items-start gap-3" data-testid="stripe-key-rejected">
          <XCircle className="w-5 h-5 text-sf-danger mt-0.5 flex-shrink-0" />
          <p className="text-sm text-sf-heading">{tp('keyRejected')}</p>
        </div>
      )}

      {(result?.missingPermissions.length ?? 0) > 0 && (
        <div className="bg-sf-warning-soft border border-sf-warning/20 p-4" data-testid="stripe-permissions-missing">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-sf-warning mt-0.5 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-sf-heading mb-3">{tp('missing.title')}</p>
              <PermissionStatusList permissions={result!.missingPermissions} />
              <p className="mt-3 text-sm text-sf-body">{tp('missing.help')}</p>
            </div>
          </div>
        </div>
      )}

      {(result?.uncheckedPermissions.length ?? 0) > 0 && (
        <div className="bg-sf-raised border border-sf-border p-4" data-testid="stripe-permissions-unchecked">
          <p className="text-sm font-medium text-sf-heading mb-1">{tp('checkFailed.title')}</p>
          <p className="text-sm text-sf-body mb-3">{tp('checkFailed.description')}</p>
          <PermissionStatusList permissions={result!.uncheckedPermissions} />
        </div>
      )}

      {readsPassed && unconfirmedNames.length > 0 && (
        <div className="bg-sf-warning-soft border border-sf-warning/20 p-4 text-sm text-sf-body" data-testid="stripe-write-unconfirmed">
          {tp('writeUnconfirmed', { names: unconfirmedNames.join(', ') })}
        </div>
      )}

      {restricted && (
        <div className="bg-sf-base border border-sf-border p-4" data-testid="stripe-write-confirm">
          <p className="text-sm font-medium text-sf-heading mb-1">{tp('writeConfirm.title')}</p>
          <p className="text-sm text-sf-body mb-3">{tp('writeConfirm.description')}</p>
          <div className="space-y-2">
            {WRITE_PERMISSIONS_TO_CONFIRM.map(perm => (
              <label key={perm.id} className="flex items-start gap-2 text-sm text-sf-body cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={confirmedWrites.has(perm.id)}
                  onChange={() => onToggleWrite(perm.id)}
                />
                <span>
                  <span className="font-medium text-sf-heading">{perm.dashboardName}</span> — {tp('access.write')}
                  {perm.level === 'recommended' && ` (${tp('level.recommended')})`}
                  <span className="block text-xs text-sf-muted">{tp(`features.${perm.id}`)}</span>
                </span>
              </label>
            ))}
          </div>
          {pending && <p className="mt-3 text-xs text-sf-muted">{tp('writeConfirm.pending')}</p>}
        </div>
      )}
    </div>
  )
}

/** Adds or removes one ticked Write permission (immutable set for React state). */
export function toggleConfirmedWrite(prev: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(prev)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}
