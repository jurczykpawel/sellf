'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { decideGuestDetails } from '@/lib/actions/guest-details'
import type { GuestDetails } from '@/lib/services/guest-details'
import { rememberGuestDetailsNotice } from './GuestDetailsNotice'

const BUTTON = 'min-h-11 px-5 py-2 border-2 font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed'
const PRIMARY = `${BUTTON} bg-sf-accent-bg border-sf-accent-bg text-white hover:bg-sf-accent-hover`
const SECONDARY = `${BUTTON} border-sf-border-medium text-sf-heading hover:bg-sf-raised`

/**
 * Details of a guest order waiting for the owner's decision. With `next` it is the screen after the first
 * sign-in and leads there; without it, the card on the profile page.
 */
export default function GuestDetailsCard({ proposal: { details, ordered_at }, next }: { proposal: GuestDetails; next?: string }) {
  const t = useTranslations('guestDetails')
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const country = details.country && /^[A-Z]{2}$/.test(details.country)
    ? new Intl.DisplayNames([locale], { type: 'region' }).of(details.country)
    : details.country
  const rows = [
    ['name', details.full_name || [details.first_name, details.last_name].filter(Boolean).join(' ')],
    ['company', details.company_name],
    ['taxId', details.tax_id],
    ['address', [details.address_line1, [details.zip_code, details.city].filter(Boolean).join(' '), country].filter(Boolean).join(', ')],
  ].filter(([, value]) => value)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date(ordered_at))

  const decide = async (confirm: boolean) => {
    setBusy(true)
    setFailed(false)
    const result = await decideGuestDetails(confirm).catch(() => ({ error: 'unexpected' }))
    if (result.error) {
      setBusy(false)
      setFailed(true)
      return
    }
    // A full load: the destination may be a route handler, and the profile form reads the saved details.
    if (next) rememberGuestDetailsNotice(confirm ? 'confirmed' : 'rejected')
    if (next) window.location.assign(next)
    else window.location.reload()
  }

  return (
    <section className="bg-sf-base border-2 border-sf-border-medium p-6">
      <h2 className="text-xl font-semibold text-sf-heading mb-2">{next ? t('title') : t('waitingTitle')}</h2>
      <p className="text-sf-body">{t(next ? 'intro' : 'waitingIntro', { date })}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 bg-sf-raised p-4 my-4">
        {rows.map(([field, value]) => (
          <div key={field} className="contents">
            <dt className="text-sf-muted">{t(`fields.${field}`)}</dt>
            <dd className="font-semibold text-sf-heading break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {next && <p className="text-sf-body mb-4">{t('after')}</p>}
      {failed && <p role="alert" className="text-sm text-sf-danger mb-3">{t('error')}</p>}
      <div className={next ? 'grid gap-2' : 'flex flex-wrap gap-3'}>
        <button type="button" disabled={busy} onClick={() => decide(true)} className={PRIMARY}>{t('confirm')}</button>
        <button type="button" disabled={busy} onClick={() => decide(false)} className={SECONDARY}>{t('reject')}</button>
        {next && <a href={next} className="min-h-11 flex items-center justify-center text-sf-accent font-semibold underline underline-offset-4">{t('later')}</a>}
      </div>
    </section>
  )
}
