'use client'

import React, { useState } from 'react'
import { useTranslations } from 'next-intl'
import { updateIntegrationsConfig } from '@/lib/actions/integrations'
import { IntegrationsInput } from '@/lib/validations/integrations'
import ConversionTrackingModeField from '@/components/ConversionTrackingModeField'
import CurrencySettings from '@/components/settings/CurrencySettings'
import GUSSettings from '@/components/settings/GUSSettings'
import ConsentModeSettings from '@/components/integrations/ConsentModeSettings'
import type { DraftError } from '@/lib/consent/external/panel'
import { toast } from 'sonner'

/**
 * Loaded config. The CAPI token itself is never sent to the browser — only
 * `facebook_capi_token_set`, whether one is stored.
 */
export type IntegrationsFormInitialData = IntegrationsInput & { facebook_capi_token_set?: boolean }

interface IntegrationsFormProps {
  initialData: IntegrationsFormInitialData | null | undefined
  /** Pro or higher: "Banner from your site" can be chosen and edited. */
  hasExternalConsent: boolean
}

export default function IntegrationsForm({ initialData, hasExternalConsent }: IntegrationsFormProps) {
  const t = useTranslations('integrations')
  const [formData, setFormData] = useState<IntegrationsInput>(() => {
    const editable: IntegrationsFormInitialData = { ...(initialData ?? {}) }
    delete editable.facebook_capi_token_set
    return editable
  })
  const [capiTokenSaved, setCapiTokenSaved] = useState<boolean>(initialData?.facebook_capi_token_set === true)
  const hasCapiToken = capiTokenSaved || !!formData.facebook_capi_token
  const [dirtyFields, setDirtyFields] = useState<Set<keyof IntegrationsInput>>(new Set())

  const [loading, setLoading] = useState(false)
  const [consentError, setConsentError] = useState<DraftError | null>(null)
  const [activeTab, setActiveTab] = useState<'analytics' | 'marketing' | 'consents' | 'currency' | 'gus'>('analytics')

  // --- CONFIG HANDLERS ---
  const handleConfigSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const external = formData.consent_provider === 'external'
    if (external && consentError) {
      setActiveTab('consents')
      toast.error(t(`consentMode.errors.${consentError.code}`, { value: consentError.value ?? '' }))
      return
    }
    setLoading(true)
    try {
      const changedData = Array.from(dirtyFields).reduce<IntegrationsInput>((payload, field) => {
        // Going back to the Sellf banner changes only the mode: the stored settings stay (no Pro needed).
        if (field !== 'external_consent' || external) payload[field] = formData[field] as never
        return payload
      }, {})
      const result = await updateIntegrationsConfig(changedData)
      if (result.error) {
        const details = 'details' in result ? result.details : undefined
        const fields = Object.entries(details ?? {})
        const translated = (field: string) => t.has(`invalidFields.${field}`)
        const messages = fields.flatMap(([field, errors]) => translated(field) ? [t(`invalidFields.${field}`)] : errors)
        const summary = fields.length > 0 && fields.every(([field]) => translated(field)) ? '' : result.error
        toast.error([summary, messages.join(' ')].filter(Boolean).join(': '))
      } else {
        toast.success(t('messages.saveSuccess'))
        if (dirtyFields.has('facebook_capi_token')) {
          // The saved token is not echoed back; keep only the "saved" state.
          // A new value was stored, null removed it, a blank value kept the old one.
          const savedToken = formData.facebook_capi_token
          setCapiTokenSaved(savedToken ? true : savedToken === null ? false : capiTokenSaved)
          setFormData(prev => ({ ...prev, facebook_capi_token: undefined }))
        }
        setDirtyFields(new Set())
      }
    } catch {
      toast.error(t('messages.saveError', { error: 'Unknown' }))
    } finally {
      setLoading(false)
    }
  }

  const handleChange = (field: keyof IntegrationsInput, value: IntegrationsInput[keyof IntegrationsInput]) => {
    setFormData(prev => ({ ...prev, [field]: value }))
    setDirtyFields(prev => new Set(prev).add(field))
  }

  // --- UI COMPONENTS ---
  const renderTabButton = ({ id, label }: { id: typeof activeTab, label: string }) => (
    <button
      type="button"
      onClick={() => setActiveTab(id)}
      className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
        activeTab === id
          ? 'border-sf-accent text-sf-accent'
          : 'border-transparent text-sf-muted hover:text-sf-body'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-6">
      {/* General Quick Start Guide */}
      <details className="group bg-gradient-to-r from-sf-success-soft to-sf-success-soft border border-sf-success/20">
        <summary className="px-6 py-4 cursor-pointer list-none flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-2xl">🚀</span>
            <div>
              <h3 className="font-semibold text-sf-success">{t('guide.quickStart.title')}</h3>
              <p className="text-xs text-sf-success">{t('guide.quickStart.subtitle')}</p>
            </div>
          </div>
          <svg className="w-5 h-5 text-sf-success transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
        </summary>
        <div className="px-6 pb-6 space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            {/* Step 1 - Analytics */}
            <div className="p-4 bg-sf-base border-2 border-sf-border-medium">
              <div className="flex items-center gap-2 mb-2">
                <span className="w-6 h-6 bg-sf-accent-soft text-sf-accent text-xs font-bold flex items-center justify-center">1</span>
                <h4 className="font-medium text-sf-heading text-sm">{t('guide.quickStart.analytics.title')}</h4>
              </div>
              <p className="text-xs text-sf-body mb-2">{t('guide.quickStart.analytics.desc')}</p>
              <div className="text-xs text-sf-muted">
                <div className="font-medium text-sf-success">{t('guide.quickStart.analytics.option1')}</div>
                <div className="text-sf-muted">{t('guide.quickStart.analytics.option2')}</div>
              </div>
            </div>

            {/* Step 2 - Marketing */}
            <div className="p-4 bg-sf-base border-2 border-sf-border-medium">
              <div className="flex items-center gap-2 mb-2">
                <span className="w-6 h-6 bg-sf-accent-soft text-sf-accent text-xs font-bold flex items-center justify-center">2</span>
                <h4 className="font-medium text-sf-heading text-sm">{t('guide.quickStart.marketing.title')}</h4>
              </div>
              <p className="text-xs text-sf-body mb-2">{t('guide.quickStart.marketing.desc')}</p>
              <ul className="text-xs text-sf-muted space-y-1">
                <li>• {t('guide.quickStart.marketing.step1')}</li>
                <li>• {t('guide.quickStart.marketing.step2')}</li>
                <li>• {t('guide.quickStart.marketing.step3')}</li>
              </ul>
            </div>

            {/* Step 3 - Consents */}
            <div className="p-4 bg-sf-base border-2 border-sf-border-medium">
              <div className="flex items-center gap-2 mb-2">
                <span className="w-6 h-6 bg-sf-warning-soft text-sf-warning text-xs font-bold flex items-center justify-center">3</span>
                <h4 className="font-medium text-sf-heading text-sm">{t('guide.quickStart.consents.title')}</h4>
              </div>
              <p className="text-xs text-sf-body mb-2">{t('guide.quickStart.consents.desc')}</p>
              <ul className="text-xs text-sf-muted space-y-1">
                <li>• {t('guide.quickStart.consents.step1')}</li>
                <li>• {t('guide.quickStart.consents.step2')}</li>
              </ul>
            </div>
          </div>

          <div className="p-3 bg-sf-success-soft">
            <p className="text-xs text-sf-success text-center">
              ✅ {t('guide.quickStart.result')}
            </p>
          </div>
        </div>
      </details>

      <div className="bg-sf-base border-2 border-sf-border-medium overflow-hidden">
        {/* Tabs Header */}
        <div className="flex border-b border-sf-border overflow-x-auto">
          {renderTabButton({ id: 'analytics', label: t('tabs.analytics') })}
          {renderTabButton({ id: 'marketing', label: t('tabs.marketing') })}
          {renderTabButton({ id: 'consents', label: t('tabs.consents') })}
          {renderTabButton({ id: 'currency', label: t('tabs.currency') })}
          {renderTabButton({ id: 'gus', label: t('tabs.gus') })}
        </div>

        {/* Content */}
        <div className="p-6">
          <form onSubmit={handleConfigSubmit}>
            {/* Locked during a save: a change made then would stay on screen without being sent. */}
            <fieldset disabled={loading} className="min-w-0">
            {/* Analytics Tab */}
            {activeTab === 'analytics' && (
              <div className="space-y-6 animate-in fade-in slide-in-from-top-2">
                {/* GTM Setup Guide */}
                <details className="group border border-sf-accent/20 bg-sf-accent-soft">
                  <summary className="px-4 py-3 cursor-pointer list-none flex items-center justify-between text-sm font-medium text-sf-accent hover:bg-sf-accent-soft transition-colors">
                    <span className="flex items-center gap-2">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      {t('guide.gtm.title')}
                    </span>
                    <svg className="w-4 h-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                  </summary>
                  <div className="px-4 pb-4 text-sm text-sf-body space-y-4">
                    <div className="border-t border-sf-accent/20 pt-4">
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.gtm.whenNeeded')}</h4>
                      <p className="text-sf-body">{t('guide.gtm.whenNeededDesc')}</p>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sf-heading mb-3">{t('guide.gtm.scenarios')}</h4>

                      <div className="space-y-3">
                        {/* Scenario 1 - Meta only */}
                        <div className="p-3 bg-sf-success-soft rounded border border-sf-success/20">
                          <div className="font-medium text-sf-success mb-2">1. {t('guide.gtm.scenario1.title')}</div>
                          <div className="text-xs space-y-1 mb-2">
                            <div className="text-sf-body">{t('guide.gtm.scenario1.gtm')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario1.gtmServer')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario1.capi')}</div>
                          </div>
                          <p className="text-xs text-sf-success">{t('guide.gtm.scenario1.desc')}</p>
                        </div>

                        {/* Scenario 2 - Meta + Umami */}
                        <div className="p-3 bg-sf-base rounded border-2 border-sf-border-medium">
                          <div className="font-medium text-teal-600 mb-2">2. {t('guide.gtm.scenario2.title')}</div>
                          <div className="text-xs space-y-1 mb-2">
                            <div className="text-sf-body">{t('guide.gtm.scenario2.gtm')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario2.gtmServer')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario2.capi')}</div>
                          </div>
                          <p className="text-xs text-sf-muted">{t('guide.gtm.scenario2.desc')}</p>
                        </div>

                        {/* Scenario 3 - GA4 standard */}
                        <div className="p-3 bg-sf-base rounded border-2 border-sf-border-medium">
                          <div className="font-medium text-sf-accent mb-2">3. {t('guide.gtm.scenario3.title')}</div>
                          <div className="text-xs space-y-1 mb-2">
                            <div className="text-sf-body">{t('guide.gtm.scenario3.gtm')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario3.gtmServer')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario3.capi')}</div>
                          </div>
                          <p className="text-xs text-sf-muted">{t('guide.gtm.scenario3.desc')}</p>
                        </div>

                        {/* Scenario 4 - Full tracking */}
                        <div className="p-3 bg-sf-base rounded border-2 border-sf-border-medium">
                          <div className="font-medium text-sf-accent mb-2">4. {t('guide.gtm.scenario4.title')}</div>
                          <div className="text-xs space-y-1 mb-2">
                            <div className="text-sf-body">{t('guide.gtm.scenario4.gtm')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario4.gtmServer')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario4.capi')}</div>
                          </div>
                          <p className="text-xs text-sf-muted">{t('guide.gtm.scenario4.desc')}</p>
                        </div>

                        {/* Scenario 5 - Google Ads */}
                        <div className="p-3 bg-sf-base rounded border-2 border-sf-border-medium">
                          <div className="font-medium text-sf-warning mb-2">5. {t('guide.gtm.scenario5.title')}</div>
                          <div className="text-xs space-y-1 mb-2">
                            <div className="text-sf-body">{t('guide.gtm.scenario5.gtm')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario5.gtmServer')}</div>
                            <div className="text-sf-body">{t('guide.gtm.scenario5.capi')}</div>
                          </div>
                          <p className="text-xs text-sf-muted">{t('guide.gtm.scenario5.desc')}</p>
                        </div>
                      </div>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.gtm.serverSetup')}</h4>
                      <p className="text-xs text-sf-body mb-2">{t('guide.gtm.serverSetupDesc')}</p>
                      <ul className="text-xs text-sf-body space-y-1 list-disc list-inside">
                        <li>{t('guide.gtm.serverOptions.stape')}</li>
                        <li>{t('guide.gtm.serverOptions.gcloud')}</li>
                        <li>{t('guide.gtm.serverOptions.aws')}</li>
                        <li>{t('guide.gtm.serverOptions.vps')}</li>
                      </ul>
                      <p className="text-xs text-sf-accent mt-2">{t('guide.gtm.serverNote')}</p>
                    </div>
                  </div>
                </details>

                <div>
                  <h3 className="text-lg font-medium text-sf-heading mb-4">{t('gtm.title')}</h3>
                  <div className="grid gap-6 md:grid-cols-2">
                    <div>
                      <label className="block text-sm font-medium text-sf-body mb-1">{t('gtm.containerId')}</label>
                      <input type="text" placeholder={t('gtm.containerIdPlaceholder')} value={formData.gtm_container_id || ''} onChange={(e) => handleChange('gtm_container_id', e.target.value)} className="w-full border-2 border-sf-border-medium px-3 py-2 bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent outline-none" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-sf-body mb-1">
                        {t('gtm.serverContainerUrl')}
                        <span className="text-xs text-sf-muted ml-2">(Advanced)</span>
                      </label>
                      <input type="text" placeholder={t('gtm.serverContainerUrlPlaceholder')} value={formData.gtm_server_container_url || ''} onChange={(e) => handleChange('gtm_server_container_url', e.target.value)} className="w-full border-2 border-sf-border-medium px-3 py-2 bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent outline-none" />
                      <p className="mt-1 text-xs text-sf-muted">{t('gtm.serverContainerHelp')}</p>
                    </div>
                  </div>
                  {formData.gtm_server_container_url && (
                    <div className="mt-4">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={formData.gtm_ss_enabled || false} onChange={(e) => handleChange('gtm_ss_enabled', e.target.checked)} className="rounded border-sf-border text-sf-accent focus:ring-sf-accent" />
                        <span className="text-sm font-medium text-sf-body">{t('gtm.ssEnabled')}</span>
                      </label>
                      <p className="mt-1 text-xs text-sf-muted ml-6">{t('gtm.ssEnabledHelp')}</p>
                      {formData.gtm_ss_enabled && (
                        <div className="mt-4 md:w-1/2">
                          <label className="block text-sm font-medium text-sf-body mb-1" htmlFor="ga4_measurement_id">{t('gtm.ga4MeasurementId')}</label>
                          <input id="ga4_measurement_id" type="text" placeholder={t('gtm.ga4MeasurementIdPlaceholder')} value={formData.ga4_measurement_id || ''} onChange={(e) => handleChange('ga4_measurement_id', e.target.value)} className="w-full border-2 border-sf-border-medium px-3 py-2 bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent outline-none" />
                          <p className="mt-1 text-xs text-sf-muted">{t('gtm.ga4MeasurementIdHelp')}</p>
                          {!formData.ga4_measurement_id && (
                            <p role="alert" className="mt-2 text-sm text-sf-warning">{t('gtm.ga4MeasurementIdMissing')}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="border-t border-sf-border my-6"></div>

                <div>
                  <div className="flex items-center gap-2 mb-4">
                    <h3 className="text-lg font-medium text-sf-heading">{t('umami.title')}</h3>
                    <span className="px-2 py-0.5 rounded text-xs bg-sf-success-soft text-sf-success font-medium">{t('umami.privacyFocused')}</span>
                  </div>
                  <div className="grid gap-6 md:grid-cols-2">
                    <div>
                      <label className="block text-sm font-medium text-sf-body mb-1">{t('umami.websiteId')}</label>
                      <input type="text" placeholder={t('umami.websiteIdPlaceholder')} value={formData.umami_website_id || ''} onChange={(e) => handleChange('umami_website_id', e.target.value)} className="w-full border-2 border-sf-border-medium px-3 py-2 bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent outline-none" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-sf-body mb-1">{t('umami.scriptUrl')}</label>
                      <input type="text" placeholder={t('umami.scriptUrlPlaceholder')} value={formData.umami_script_url || ''} onChange={(e) => handleChange('umami_script_url', e.target.value)} className="w-full border-2 border-sf-border-medium px-3 py-2 bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent outline-none" />
                      <p className="mt-1 text-xs text-sf-muted">{t('umami.default')}: https://cloud.umami.is/script.js</p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Marketing Tab */}
            {activeTab === 'marketing' && (
              <div className="space-y-6 animate-in fade-in slide-in-from-top-2">
                {/* Facebook CAPI Setup Guide */}
                <details className="group border border-sf-border-accent bg-sf-accent-soft">
                  <summary className="px-4 py-3 cursor-pointer list-none flex items-center justify-between text-sm font-medium text-sf-accent hover:bg-sf-accent-soft transition-colors">
                    <span className="flex items-center gap-2">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      {t('guide.facebook.title')}
                    </span>
                    <svg className="w-4 h-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                  </summary>
                  <div className="px-4 pb-4 text-sm text-sf-body space-y-4">
                    {/* Quick Start - highlighted section */}
                    <div className="border-t border-sf-border-accent pt-4">
                      <div className="p-4 bg-sf-success-soft border border-sf-success/20">
                        <h4 className="font-semibold text-sf-success mb-2 flex items-center gap-2">
                          <span className="text-lg">🚀</span> {t('guide.facebook.quickStart')}
                        </h4>
                        <p className="text-xs text-sf-success mb-3">{t('guide.facebook.quickStartDesc')}</p>
                        <ol className="list-decimal list-inside space-y-2 text-sf-success text-xs mb-3">
                          <li>{t('guide.facebook.quickStartSteps.step1')}</li>
                          <li>{t('guide.facebook.quickStartSteps.step2')}</li>
                          <li>{t('guide.facebook.quickStartSteps.step3')}</li>
                          <li>{t('guide.facebook.quickStartSteps.step4')}</li>
                        </ol>
                        <p className="text-xs text-sf-success font-medium mb-2">✅ {t('guide.facebook.quickStartResult')}</p>
                        <p className="text-xs text-sf-success italic">{t('guide.facebook.quickStartOptional')}</p>
                      </div>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.facebook.whatIs')}</h4>
                      <p className="text-sf-body text-xs">{t('guide.facebook.whatIsDesc')}</p>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.facebook.howToSetup')}</h4>
                      <ol className="list-decimal list-inside space-y-2 text-sf-body text-xs">
                        <li>{t('guide.facebook.step1')}</li>
                        <li>{t('guide.facebook.step2')}</li>
                        <li>{t('guide.facebook.step3')}</li>
                        <li>{t('guide.facebook.step4')}</li>
                        <li>{t('guide.facebook.step5')}</li>
                      </ol>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.facebook.deduplication')}</h4>
                      <p className="text-sf-body text-xs mb-2">{t('guide.facebook.deduplicationDesc')}</p>
                      <div className="p-3 bg-sf-base rounded border-2 border-sf-border-medium">
                        <pre className="text-xs text-sf-body whitespace-pre-wrap">
{`Browser → FB Pixel (event_id: abc-123)
       → CAPI     (event_id: abc-123)
              ↓
Facebook: 1 konwersja (deduplikacja po event_id)`}
                        </pre>
                      </div>
                    </div>

                    <div className="p-3 bg-sf-base rounded border-2 border-sf-border-medium">
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.facebook.recommendation')}</h4>
                      <p className="text-xs text-sf-body mb-3">{t('guide.facebook.recommendationDesc')}</p>
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-sf-border">
                            <th className="text-left py-2 pr-2 text-sf-body">{t('guide.facebook.recommendationTable.feature')}</th>
                            <th className="text-left py-2 pr-2 text-sf-body">{t('guide.facebook.recommendationTable.ourCapi')}</th>
                            <th className="text-left py-2 text-sf-body">{t('guide.facebook.recommendationTable.gtmServer')}</th>
                          </tr>
                        </thead>
                        <tbody className="text-sf-body">
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.facebook.recommendationTable.consentIntegration')}</td>
                            <td className="py-2 pr-2">{t('guide.facebook.recommendationTable.consentOur')}</td>
                            <td className="py-2">{t('guide.facebook.recommendationTable.consentGtm')}</td>
                          </tr>
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.facebook.recommendationTable.setup')}</td>
                            <td className="py-2 pr-2">{t('guide.facebook.recommendationTable.setupOur')}</td>
                            <td className="py-2">{t('guide.facebook.recommendationTable.setupGtm')}</td>
                          </tr>
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.facebook.recommendationTable.cost')}</td>
                            <td className="py-2 pr-2">{t('guide.facebook.recommendationTable.costOur')}</td>
                            <td className="py-2">{t('guide.facebook.recommendationTable.costGtm')}</td>
                          </tr>
                          <tr>
                            <td className="py-2 pr-2">{t('guide.facebook.recommendationTable.adBlockBypass')}</td>
                            <td className="py-2 pr-2">{t('guide.facebook.recommendationTable.adBlockOur')}</td>
                            <td className="py-2">{t('guide.facebook.recommendationTable.adBlockGtm')}</td>
                          </tr>
                        </tbody>
                      </table>
                      <p className="text-xs text-sf-muted mt-2 italic">{t('guide.facebook.recommendationNote')}</p>
                    </div>

                    <div className="p-3 bg-sf-warning-soft rounded border border-sf-warning/20">
                      <h4 className="font-semibold text-sf-warning mb-1">{t('guide.facebook.gtmWarning')}</h4>
                      <p className="text-xs text-sf-warning">{t('guide.facebook.gtmWarningDesc')}</p>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.facebook.trackedEvents')}</h4>
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-sf-border">
                            <th className="text-left py-2 pr-2">{t('guide.facebook.action')}</th>
                            <th className="text-left py-2 pr-2">{t('guide.facebook.event')}</th>
                            <th className="text-left py-2">{t('guide.facebook.location')}</th>
                          </tr>
                        </thead>
                        <tbody className="text-sf-body">
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.facebook.viewProduct')}</td>
                            <td className="py-2 pr-2">ViewContent</td>
                            <td className="py-2">{t('guide.facebook.checkoutPage')}</td>
                          </tr>
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.facebook.startCheckout')}</td>
                            <td className="py-2 pr-2">InitiateCheckout</td>
                            <td className="py-2">{t('guide.facebook.checkoutPage')}</td>
                          </tr>
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.facebook.addPayment')}</td>
                            <td className="py-2 pr-2">AddPaymentInfo</td>
                            <td className="py-2">{t('guide.facebook.paymentForm')}</td>
                          </tr>
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.facebook.purchase')}</td>
                            <td className="py-2 pr-2">Purchase</td>
                            <td className="py-2">{t('guide.facebook.successPage')}</td>
                          </tr>
                          <tr>
                            <td className="py-2 pr-2">{t('guide.facebook.freeProduct')}</td>
                            <td className="py-2 pr-2">Lead</td>
                            <td className="py-2">{t('guide.facebook.grantAccess')}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </details>

                <div>
                  <h3 className="text-lg font-medium text-sf-heading mb-4">{t('facebook.title')}</h3>
                  <div className="grid gap-6 md:grid-cols-2">
                    <div>
                      <label className="block text-sm font-medium text-sf-body mb-1">{t('facebook.pixelId')}</label>
                      <input type="text" placeholder={t('facebook.pixelIdPlaceholder')} value={formData.facebook_pixel_id || ''} onChange={(e) => handleChange('facebook_pixel_id', e.target.value)} className="w-full border-2 border-sf-border-medium px-3 py-2 bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent outline-none" />
                    </div>
                    <div className="md:col-span-2">
                        <label className="block text-sm font-medium text-sf-body mb-1">{t('facebook.capiToken')}</label>
                        <div className="flex gap-2">
                          <input type="password" autoComplete="off" value={formData.facebook_capi_token || ''} placeholder={capiTokenSaved ? '••••••••••••••••' : undefined} onChange={(e) => handleChange('facebook_capi_token', e.target.value || (capiTokenSaved ? '' : null))} className="w-full border-2 border-sf-border-medium px-3 py-2 bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent outline-none" />
                          {capiTokenSaved && (
                            <button
                              type="button"
                              onClick={() => {
                                setCapiTokenSaved(false)
                                handleChange('facebook_capi_token', null)
                              }}
                              className="px-3 py-2 text-sm border-2 border-sf-border-medium text-sf-body hover:text-sf-heading whitespace-nowrap"
                            >
                              {t('facebook.capiTokenRemove')}
                            </button>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-sf-muted">{capiTokenSaved ? t('facebook.capiTokenSaved') : t('facebook.capiTokenHelp')}</p>
                    </div>
                    <div className="md:col-span-2">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          id="fb_capi_enabled"
                          checked={formData.fb_capi_enabled ?? false}
                          onChange={(e) => handleChange('fb_capi_enabled', e.target.checked)}
                          disabled={!hasCapiToken}
                          className="w-4 h-4 text-sf-accent rounded border-sf-border focus:ring-sf-accent disabled:opacity-50"
                        />
                        <label htmlFor="fb_capi_enabled" className={`text-sm font-medium ${!hasCapiToken ? 'text-sf-muted' : 'text-sf-body'}`}>
                          {t('facebook.enableCAPI')}
                        </label>
                      </div>
                      {formData.fb_capi_enabled && !hasCapiToken && (
                        <p className="mt-1 text-xs text-amber-600">{t('facebook.capiTokenRequired')}</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Consents Tab */}
            {activeTab === 'consents' && (
              <div className="space-y-6 animate-in fade-in slide-in-from-top-2">
                {/* Consent Guide */}
                <details className="group border border-sf-warning/20 bg-sf-warning-soft">
                  <summary className="px-4 py-3 cursor-pointer list-none flex items-center justify-between text-sm font-medium text-sf-warning hover:bg-sf-warning-soft transition-colors">
                    <span className="flex items-center gap-2">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      {t('guide.consent.title')}
                    </span>
                    <svg className="w-4 h-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                  </summary>
                  <div className="px-4 pb-4 text-sm text-sf-body space-y-4">
                    <div className="border-t border-sf-warning/20 pt-4">
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.consent.howItWorks')}</h4>
                      <p className="text-sf-body text-xs">{t('guide.consent.howItWorksDesc')}</p>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sf-heading mb-2">{t('guide.consent.consentModes')}</h4>
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-sf-border">
                            <th className="text-left py-2 pr-2">{t('guide.consent.scenario')}</th>
                            <th className="text-left py-2 pr-2">{t('guide.consent.clientSide')}</th>
                            <th className="text-left py-2">{t('guide.consent.serverSide')}</th>
                          </tr>
                        </thead>
                        <tbody className="text-sf-body">
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.consent.userAccepts')}</td>
                            <td className="py-2 pr-2">✅ {t('guide.consent.allEvents')}</td>
                            <td className="py-2">✅ {t('guide.consent.allEvents')}</td>
                          </tr>
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.consent.userDeclinesStrict')}</td>
                            <td className="py-2 pr-2">❌ {t('guide.consent.blocked')}</td>
                            <td className="py-2">❌ {t('guide.consent.blocked')}</td>
                          </tr>
                          <tr className="border-b border-sf-border">
                            <td className="py-2 pr-2">{t('guide.consent.userDeclinesLimited')}</td>
                            <td className="py-2 pr-2">❌ {t('guide.consent.blocked')}</td>
                            <td className="py-2">⚠️ {t('guide.consent.purchaseLeadLdu')}</td>
                          </tr>
                          <tr>
                            <td className="py-2 pr-2">{t('guide.consent.userDeclinesPermissive')}</td>
                            <td className="py-2 pr-2">❌ {t('guide.consent.blocked')}</td>
                            <td className="py-2">✅ {t('guide.consent.purchaseLeadFull')}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </details>

                <ConsentModeSettings
                  provider={formData.consent_provider === 'external' ? 'external' : 'sellf'}
                  stored={formData.external_consent}
                  hasPro={hasExternalConsent}
                  saved={dirtyFields.size === 0}
                  onProvider={(provider) => handleChange('consent_provider', provider)}
                  onSettings={(value, error) => { setConsentError(error); handleChange('external_consent', value) }}
                  sellfOptions={
                    <div className="flex items-center h-5 gap-3">
                      <input id="consent" type="checkbox" checked={formData.cookie_consent_enabled} onChange={(e) => handleChange('cookie_consent_enabled', e.target.checked)} className="w-4 h-4 text-sf-accent rounded" />
                      <label htmlFor="consent" className="text-sm font-medium text-sf-heading">{t('cookieConsent.requireConsent')}</label>
                    </div>
                  }
                />

                 {/* Conversion tracking mode (radio group) */}
                 <ConversionTrackingModeField
                   value={formData.conversion_tracking_mode ?? 'strict'}
                   onChange={(mode) => handleChange('conversion_tracking_mode', mode)}
                   disabled={!formData.fb_capi_enabled && !formData.gtm_ss_enabled}
                   t={t}
                 />
              </div>
            )}

            {!['currency', 'gus'].includes(activeTab) && (
                <div className="mt-6 border-t pt-4 flex justify-end">
                    <button type="submit" disabled={loading} className="px-4 py-2 bg-sf-accent-bg hover:bg-sf-accent-hover text-white">{loading ? t('messages.saving') : t('saveConfig')}</button>
                </div>
            )}
            </fieldset>
          </form>

          {/* Currency Tab */}
          {activeTab === 'currency' && (
            <div className="animate-in fade-in slide-in-from-top-2">
              <CurrencySettings />
            </div>
          )}

          {/* GUS Tab */}
          {activeTab === 'gus' && (
            <div className="animate-in fade-in slide-in-from-top-2">
              <GUSSettings />
            </div>
          )}

        </div>
      </div>

    </div>
  )
}
