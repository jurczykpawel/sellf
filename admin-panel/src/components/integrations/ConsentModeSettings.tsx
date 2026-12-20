'use client'

/**
 * "Consents" tab: who asks the buyer for consent. "Banner from your site" (Pro) takes the seller's consent
 * system, its code and names, and checks live what the shop reads from it.
 *
 * @see docs/agents/features/consent-providers.md
 */
import React, { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { detectAdapterFromSnippet, type AdapterId } from '@/lib/consent/external/adapter-ids'
import { checkConsentInShop, type LiveCheckResult } from '@/lib/consent/external/live-check'
import { draftFromSettings, settingsFromDraft, type ConsentDraft, type DraftError } from '@/lib/consent/external/panel'
import type { ConsentProvider, ExternalConsentSettings } from '@/lib/consent/external/settings'

export const SELLF_PRO_URL = 'https://sellf.techskills.academy/checkout/sellf-pro'

const NAMES: Partial<Record<AdapterId, string>> = {
  trackstack: 'TrackStack', cookiebot: 'Cookiebot', cookieyes: 'CookieYes', onetrust: 'OneTrust',
  didomi: 'Didomi', klaro: 'Klaro', vanilla: 'vanilla-cookieconsent', tcf: 'IAB TCF', gcm: 'Google Consent Mode',
}
const CHIPS = ['auto', 'trackstack', 'cookiebot', 'cookieyes', 'onetrust', 'didomi', 'klaro', 'other', 'custom'] as const
const MAPPING_FIELDS: Partial<Record<AdapterId, ReadonlyArray<'cookie' | 'analytics' | 'marketing'>>> = {
  klaro: ['cookie', 'analytics', 'marketing'], custom: ['cookie', 'analytics', 'marketing'],
  onetrust: ['analytics', 'marketing'], didomi: ['analytics', 'marketing'], vanilla: ['cookie'],
}
const INPUT = 'w-full border-2 border-sf-border-medium px-3 py-2 bg-sf-input text-sf-heading text-sm focus:ring-2 focus:ring-sf-accent outline-none disabled:opacity-60'

interface Props {
  provider: ConsentProvider
  stored: unknown
  hasPro: boolean
  /** No unsaved changes: the live check reads what the shop already serves. */
  saved: boolean
  /** Settings of the Sellf banner, shown in that mode. */
  sellfOptions: React.ReactNode
  onProvider: (provider: ConsentProvider) => void
  onSettings: (value: ExternalConsentSettings, error: DraftError | null) => void
}

export default function ConsentModeSettings({ provider, stored, hasPro, saved, sellfOptions, onProvider, onSettings }: Props) {
  const t = useTranslations('integrations.consentMode')
  const locale = useLocale()
  const [draft, setDraft] = useState<ConsentDraft>(() => draftFromSettings(stored))
  const [check, setCheck] = useState<'idle' | 'running' | 'failed' | LiveCheckResult>('idle')
  const external = provider === 'external'
  const built = settingsFromDraft(draft)
  const result = typeof check === 'object' ? check : null
  const trackstack = draft.adapter === 'trackstack'
  const detected = result?.adapter ?? detectAdapterFromSnippet(built.value.snippet)
  const autoBlocking = built.value.snippet.some(s => s.attrs['data-blockingmode'] === 'auto')
  const systemName = (id: AdapterId | 'auto') => (id !== 'auto' && NAMES[id]) || t(`system.${id}`)

  const update = (patch: Partial<ConsentDraft>) => {
    const next = { ...draft, ...patch }
    setDraft(next)
    setCheck('idle')
    const { value, error } = settingsFromDraft(next)
    onSettings(value, error)
  }
  const choose = (next: ConsentProvider) => {
    onProvider(next)
    if (next === 'external') onSettings(built.value, built.error)
  }
  const runCheck = async () => {
    setCheck('running')
    try {
      setCheck(await checkConsentInShop(built.value, `/${locale}/privacy`))
    } catch {
      setCheck('failed')
    }
  }

  const card = (value: ConsentProvider, disabled: boolean) => (
    <label className={`flex items-start gap-3 p-4 border-2 ${provider === value ? 'border-sf-accent bg-sf-accent-soft' : 'border-sf-border-medium'} ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
      <input type="radio" name="consent_provider" value={value} checked={provider === value} disabled={disabled} onChange={() => choose(value)} className="w-4 h-4 mt-1 text-sf-accent" />
      <span className="flex-1">
        <span className="block text-sm font-semibold text-sf-heading">
          {t(`${value}.title`)}
          {value === 'external' && <span className="ml-2 px-1.5 py-0.5 text-[10px] font-semibold bg-sf-accent-bg text-white">PRO</span>}
        </span>
        <span className="mt-1 block text-xs text-sf-body">{t(`${value}.description`)}</span>
        {value === 'external' && !hasPro && (
          <span className="mt-2 block text-xs text-sf-body">
            {t('proRequired')}{' '}
            <a href={SELLF_PRO_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-sf-accent underline">{t('seePro')} →</a>
          </span>
        )}
      </span>
    </label>
  )

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-medium text-sf-heading">{t('title')}</h3>
        <p className="text-xs text-sf-body">{t('help')}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {card('sellf', false)}
        {card('external', !hasPro && !external)}
      </div>

      {!external && !hasPro && <p className="p-3 border border-sf-accent/20 bg-sf-accent-soft text-sm text-sf-heading">{t('shownTwice')}</p>}
      {!external && sellfOptions}
      {external && !hasPro && <p role="status" className="p-3 border border-sf-warning/20 bg-sf-warning-soft text-sm text-sf-heading">{t('proLapsed')}</p>}

      {external && (
        <fieldset disabled={!hasPro} className="space-y-5 min-w-0">
          <div>
            <p className="text-sm font-medium text-sf-heading mb-2">{t('systemLabel')}</p>
            <div className="flex flex-wrap gap-2">
              {[...CHIPS, ...(draft.adapter === 'vanilla' ? ['vanilla' as const] : [])].map(chip => {
                const selected = chip === 'other' ? draft.adapter === 'tcf' || draft.adapter === 'gcm' : draft.adapter === chip
                const found = chip === 'other' ? detected === 'tcf' || detected === 'gcm' : detected === chip
                return (
                  <button key={chip} type="button" aria-pressed={selected} data-adapter={chip} data-detected={found ? detected : undefined}
                    onClick={() => update({ adapter: chip === 'other' ? 'tcf' : chip, ...(trackstack !== (chip === 'trackstack') ? { code: '' } : {}) })}
                    className={`px-3 py-1.5 text-sm border-2 text-sf-heading ${selected ? 'border-sf-accent bg-sf-accent-soft' : found ? 'border-sf-success/60' : 'border-sf-border-medium'}`}>
                    {chip === 'other' ? t('system.other') : systemName(chip)}
                    {found && <span className="ml-1.5 text-xs text-sf-success">✓ {t('detectedMark')}</span>}
                  </button>
                )
              })}
            </div>
            {(draft.adapter === 'tcf' || draft.adapter === 'gcm') && (
              <div className="mt-2 flex gap-4">
                {(['tcf', 'gcm'] as const).map(id => (
                  <label key={id} className="flex items-center gap-2 text-sm text-sf-body">
                    <input type="radio" name="consent_other" checked={draft.adapter === id} onChange={() => update({ adapter: id })} />{NAMES[id]}
                  </label>
                ))}
              </div>
            )}
          </div>

          {draft.adapter !== 'auto' && MAPPING_FIELDS[draft.adapter] && (
            <div className="grid gap-3 md:grid-cols-3">
              {MAPPING_FIELDS[draft.adapter]!.map(field => (
                <label key={field} className="block text-sm text-sf-body">
                  {t(`mapping.${draft.adapter}.${field}`)}
                  <input type="text" name={`consent_${field}`} value={draft[field]} onChange={e => update({ [field]: e.target.value })} className={`${INPUT} mt-1`} />
                </label>
              ))}
            </div>
          )}

          <div>
            <label htmlFor="consent_code" className="block text-sm font-medium text-sf-heading mb-1">{t(trackstack ? 'trackstackLabel' : 'codeLabel')}</label>
            <textarea id="consent_code" rows={6} spellCheck={false} value={draft.code} onChange={e => update({ code: e.target.value })}
              aria-invalid={Boolean(built.error)} className={`${INPUT} font-mono text-xs ${built.error ? 'border-sf-danger' : ''}`} />
            {built.error && <p role="alert" className="mt-1 text-xs text-sf-danger">{t(`errors.${built.error.code}`, { value: built.error.value ?? '' })}</p>}
            <p className="mt-1 text-xs text-sf-muted">{t(trackstack ? 'trackstackHelp' : 'codeHelp')}</p>
            {autoBlocking && <p className="mt-2 p-3 bg-sf-warning-soft border border-sf-warning/20 text-xs text-sf-warning">{t('cookiebotAutoBlocking')}</p>}
            {draft.origins.length > 0 && (
              <div className="mt-2 text-xs text-sf-body">
                {t('allowedOrigins')}
                {draft.origins.map(origin => (
                  <span key={origin} className="ml-2 inline-flex items-center gap-1 border border-sf-border-medium px-2 py-0.5">
                    <code>{origin}</code>
                    <button type="button" aria-label={t('removeOrigin', { origin })} onClick={() => update({ origins: draft.origins.filter(o => o !== origin) })}>×</button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {result && result.adapter && result.consent !== 'unknown' && (
            <div role="status" data-testid="consent-check-ok" className="p-3 border border-sf-success/20 bg-sf-success-soft">
              <p className="text-sm text-sf-heading">✓ {t('check.found', { system: systemName(result.adapter) })}</p>
              <p className="mt-1 text-xs text-sf-body">{t('check.decision', { analytics: t(result.consent.analytics ? 'yes' : 'no'), marketing: t(result.consent.marketing ? 'yes' : 'no') })}</p>
            </div>
          )}
          {(check === 'failed' || (result && (!result.adapter || result.consent === 'unknown'))) && (
            <div role="alert" data-testid="consent-check-missing" className="p-3 border border-sf-danger/30 bg-sf-danger-soft space-y-1">
              <p className="text-sm text-sf-heading">{t('check.missing')}</p>
              <p className="text-xs text-sf-body">
                {result?.adapter
                  ? t('check.noDecision', { system: systemName(result.adapter), host: window.location.host })
                  : t('check.noSystem')}
              </p>
              <p className="text-xs text-sf-body">{t('check.meanwhile')}</p>
              {result?.blocked.filter(origin => !draft.origins.includes(origin)).map(origin => (
                <p key={origin} className="text-xs text-sf-body">
                  {t('check.blocked')} <code className="text-sf-heading">{origin}</code>
                  <button type="button" onClick={() => update({ origins: [...draft.origins, origin] })} className="ml-2 px-2 py-0.5 border-2 border-sf-border-medium text-sf-heading">{t('check.allow')}</button>
                </p>
              ))}
              <p className="text-xs text-sf-heading">{t('check.canSave')}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={runCheck} disabled={!saved || Boolean(built.error) || check === 'running'}
              className="px-4 py-2 text-sm font-medium border-2 border-sf-border-medium text-sf-heading disabled:opacity-50">
              {t(check === 'running' ? 'check.running' : 'check.button')}
            </button>
            <span className="text-xs text-sf-muted">{t(saved ? 'check.help' : 'check.saveFirst')}</span>
          </div>

          <div className="border border-sf-warning/20 bg-sf-warning-soft p-4">
            <p className="text-sm font-semibold text-sf-warning">{t('changes.title')}</p>
            <ul className="mt-2 list-disc pl-5 space-y-1 text-sm text-sf-body">
              <li>{t('changes.banner')}</li>
              <li>{t('changes.preferences')}</li>
              <li>{t(trackstack ? 'changes.tagsTrackstack' : 'changes.tags')}</li>
            </ul>
            <p className="mt-2 text-xs text-sf-heading">{t('changes.stays')}</p>
          </div>
        </fieldset>
      )}
    </div>
  )
}
