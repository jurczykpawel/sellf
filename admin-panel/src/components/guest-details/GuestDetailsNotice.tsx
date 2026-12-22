'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import Link from '@/components/ui/LocaleLink'

const KEY = 'sf_guest_details_notice'
type Decision = 'confirmed' | 'rejected'

/** Storage a browser blocks throws: the buyer then goes on without the notice. */
export function rememberGuestDetailsNotice(decision: Decision) {
  try {
    sessionStorage.setItem(KEY, decision)
  } catch {}
}

/** The remembered decision, given once. */
function takeGuestDetailsNotice(): Decision | null {
  try {
    const stored = sessionStorage.getItem(KEY)
    sessionStorage.removeItem(KEY)
    return stored === 'confirmed' || stored === 'rejected' ? stored : null
  } catch {
    return null
  }
}

/** Says once, on the page the buyer lands on, what happened to the details. */
export default function GuestDetailsNotice() {
  const t = useTranslations('guestDetails')
  const [decision, setDecision] = useState<Decision | null>(null)

  // After hydration: the server render has no session storage.
  useEffect(() => {
    const timer = setTimeout(() => setDecision(takeGuestDetailsNotice()))
    return () => clearTimeout(timer)
  }, [])

  if (!decision) return null
  return (
    <div role="status" className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl flex items-start gap-3 bg-sf-base border-2 border-sf-border-medium p-4 shadow-lg">
      <p className="flex-1 text-sm text-sf-body">
        <strong className="text-sf-heading">{t(`${decision}.title`)}</strong> {t(`${decision}.text`)}{' '}
        <Link href="/profile" className="text-sf-accent underline">{t('openProfile')}</Link>
      </p>
      <button type="button" onClick={() => setDecision(null)} aria-label={t('close')} className="min-h-11 min-w-11 -m-2 text-sf-muted">✕</button>
    </div>
  )
}
