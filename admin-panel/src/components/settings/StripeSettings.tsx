'use client'

import { useStripeActionError } from '@/components/stripe/useStripeActionError'
import { useState, useEffect, useCallback } from 'react'
import { Shield, ExternalLink, Settings, CheckCircle2, AlertCircle, Info, Copy, Check, Globe } from 'lucide-react'
import { StripeConfigWizard } from '@/components/stripe/StripeConfigWizard'
import { StripeKeyPermissionReview, toggleConfirmedWrite } from '@/components/stripe/StripeKeyPermissionReview'
import { listStripeConfigs, getStripeAccountInfo, getStripeKeySource, getWebhookRegistrationInfo, createStripeWebhookEndpoint, recheckStripeKeyPermissions } from '@/lib/actions/stripe-config'
import { STRIPE_API_VERSION, STRIPE_WEBHOOK_EVENTS } from '@/lib/constants'
import { needsStripeKeyRecheck } from '@/lib/stripe/key-permissions'
import type { PermissionVerificationResult, StripeConfigSummary, StripeKeySourceInfo, WebhookRegistrationInfo } from '@/types/stripe-config'
import { useLocale, useTranslations } from 'next-intl'
import SourceBadge from '@/components/ui/SourceBadge'
import { useAuth } from '@/contexts/AuthContext'
import { formatAdminDate } from '@/lib/timezone';

type PermissionCheckState =
  | { status: 'checking' }
  | { status: 'done'; result: PermissionVerificationResult }
  | { status: 'failed' }

// Session-level cache for Stripe account info — cleared on config change
let _accountInfoCache: { accountId: string | null; accountName: string | null } | null | undefined = undefined

export default function StripeSettings({ siteUrl }: { siteUrl: string }) {
 const actionError = useStripeActionError()
 const t = useTranslations('settings.stripe')
  const locale = useLocale();
 const { role } = useAuth()
 const [isWizardOpen, setIsWizardOpen] = useState(false)
 const [configs, setConfigs] = useState<StripeConfigSummary[]>([])
 const [keySource, setKeySource] = useState<StripeKeySourceInfo>({ activeSource: 'none', dbConfigured: false, envConfigured: false, dbUnreadable: false })
 const [loading, setLoading] = useState(true)
 const [copied, setCopied] = useState(false)
 const [webhookInfo, setWebhookInfo] = useState<WebhookRegistrationInfo | null>(null)
 const [webhookRegistering, setWebhookRegistering] = useState(false)
 const [webhookError, setWebhookError] = useState<string | null>(null)
 const [accountInfo, setAccountInfo] = useState<{ accountId: string | null; accountName: string | null } | null>(null)
 const [permissionChecks, setPermissionChecks] = useState<Record<string, PermissionCheckState>>({})

 const fetchConfigs = useCallback(async (invalidateAccountCache = false) => {

 if (invalidateAccountCache) _accountInfoCache = undefined
 try {
 const accountInfoPromise = _accountInfoCache !== undefined
 ? Promise.resolve(_accountInfoCache)
 : getStripeAccountInfo()

 const [configsResult, sourceResult, accountInfoResult, webhookInfoResult] = await Promise.all([
 listStripeConfigs(),
 getStripeKeySource(),
 accountInfoPromise,
 getWebhookRegistrationInfo(),
 ])

 if (configsResult.success && configsResult.data) {
 setConfigs(configsResult.data)
 }
 setKeySource(sourceResult)
 _accountInfoCache = accountInfoResult
 setAccountInfo(accountInfoResult)
 setWebhookInfo(webhookInfoResult)
 } catch (error) {
 console.error('Failed to load Stripe configs:', error)
 } finally {
 setLoading(false)
 }
 }, []);

 const loadConfigs = (invalidateAccountCache = false) => {
   setLoading(true);
   return fetchConfigs(invalidateAccountCache);
 };

 useEffect(() => {
 fetchConfigs()
 }, [fetchConfigs])

 const activeConfigs = configs.filter((c) => c.is_active)
 const webhookUrl = `${siteUrl}/api/webhooks/stripe`
 const isLocalUrl = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(siteUrl)

 const handleCopy = async () => {
   await navigator.clipboard.writeText(webhookUrl)
   setCopied(true)
   setTimeout(() => setCopied(false), 2000)
 }

 // Only on the admin's click: opening Settings never calls Stripe for this.
 const handleRecheckPermissions = async (configId: string, confirmedWrites: string[]) => {
   setPermissionChecks(prev => ({ ...prev, [configId]: { status: 'checking' } }))
   const result = await recheckStripeKeyPermissions(configId, confirmedWrites)
   setPermissionChecks(prev => ({
     ...prev,
     [configId]: result.success && result.data ? { status: 'done', result: result.data } : { status: 'failed' },
   }))
   if (result.success && result.data && result.data.uncheckedPermissions.length === 0) await fetchConfigs()
 }

 const handleRegisterWebhook = async () => {
   setWebhookRegistering(true)
   setWebhookError(null)
   const result = await createStripeWebhookEndpoint()
   if (result.success && result.data) {
     setWebhookInfo(result.data)
   } else if (!result.success) {
     setWebhookError(actionError(result.errorCode))
   }
   setWebhookRegistering(false)
 }

 if (loading) {
 return (
 <div className="bg-sf-base border-2 border-sf-border-medium p-6">
 <div className="animate-pulse space-y-4">
 <div className="h-4 bg-sf-raised w-1/4"></div>
 <div className="h-20 bg-sf-raised"></div>
 </div>
 </div>
 )
 }

 return (
 <>
 <div className="bg-sf-base border-2 border-sf-border-medium p-6">
 <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
 <div>
 <div className="flex items-center gap-2 mb-2">
 <h2 className="text-xl font-semibold text-sf-heading">
 {t('title')}
 </h2>
 <SourceBadge
 source={keySource.activeSource === 'none' ? 'default' : keySource.activeSource}
 envAlsoSet={keySource.activeSource === 'db' && keySource.envConfigured}
 />
 </div>
 <p className="text-sm text-sf-body">
 {t('subtitle')}
 </p>
 </div>
 <Shield className="w-8 h-8 text-sf-accent" />
 </div>

 {/* A stored key that cannot be decrypted: Stripe silently uses the env key (or nothing) instead */}
 {keySource.dbUnreadable && (
 <div role="alert" data-testid="stripe-key-unreadable" className="mb-6 bg-sf-danger-soft border border-sf-danger/20 p-4">
 <div className="flex items-start gap-3">
 <AlertCircle className="w-5 h-5 text-sf-danger mt-0.5 flex-shrink-0" />
 <div className="flex-1">
 <p className="text-sm font-medium text-sf-heading mb-1">
 {t('currentMethod.unreadable.title')}
 </p>
 <p className="text-sm text-sf-body">
 {t(keySource.envConfigured ? 'currentMethod.unreadable.descriptionEnv' : 'currentMethod.unreadable.descriptionNone')}
 </p>
 </div>
 </div>
 </div>
 )}

 {/* Configuration Method Info Banner */}
 {keySource.activeSource === 'none' && (
 <div className="mb-6 bg-sf-warning-soft border border-sf-warning/20 p-4">
 <div className="flex items-start gap-3">
 <Info className="w-5 h-5 text-sf-warning mt-0.5 flex-shrink-0" />
 <div className="flex-1">
 <p className="text-sm font-medium text-sf-heading mb-1">
 {t('currentMethod.notConfigured.title')}
 </p>
 <p className="text-sm text-sf-body">
 {t('currentMethod.notConfigured.description')}
 </p>
 </div>
 </div>
 </div>
 )}

 {keySource.activeSource === 'env' && (
 <div className="mb-6 bg-sf-accent-soft border border-sf-accent/20 p-4">
 <div className="flex items-start gap-3">
 <AlertCircle className="w-5 h-5 text-sf-accent mt-0.5 flex-shrink-0" />
 <div className="flex-1">
 <p className="text-sm font-medium text-sf-heading mb-1">
 {t('currentMethod.env.title')}
 </p>
 <p className="text-sm text-sf-body mb-3">
 {t('currentMethod.env.description')}
 </p>
 {accountInfo?.accountName && (
 <div className="inline-flex items-center gap-1.5 px-2.5 py-1 mb-3 bg-sf-base/60 border border-sf-accent/20 text-sf-heading text-sm font-medium">
 <CheckCircle2 className="w-3.5 h-3.5 text-sf-accent flex-shrink-0" />
 {accountInfo.accountName}
 </div>
 )}
 <p className="text-xs text-sf-muted">
 {t('currentMethod.env.alternative')}
 </p>
 {keySource.envKey?.restricted && (
 <StripeKeyPermissionCheck
 needsCheck={keySource.envKey.needsCheck}
 check={permissionChecks.env}
 onCheck={confirmedWrites => handleRecheckPermissions('env', confirmedWrites)}
 t={t}
 />
 )}
 </div>
 </div>
 </div>
 )}

 {keySource.activeSource === 'db' && activeConfigs.length > 0 && (
 <div className="mb-6 bg-sf-success-soft border border-sf-success/20 p-4">
 <div className="flex items-start gap-3">
 <CheckCircle2 className="w-5 h-5 text-sf-success mt-0.5 flex-shrink-0" />
 <div className="flex-1">
 <p className="text-sm font-medium text-sf-heading mb-1">
 {t('currentMethod.database.title')}
 </p>
 <p className="text-sm text-sf-body mb-3">
 {t('currentMethod.database.description')}
 </p>
 <div className="space-y-3 mt-3">
 {activeConfigs.map((config) => (
 <div
 key={config.id}
 className="bg-sf-base/50 p-3 border border-sf-success/20"
 >
 {accountInfo?.accountName && (
 <div className="inline-flex items-center gap-1.5 px-2.5 py-1 mb-2 bg-sf-base/60 border border-sf-success/20 text-sf-heading text-sm font-medium">
 <CheckCircle2 className="w-3.5 h-3.5 text-sf-success flex-shrink-0" />
 {accountInfo.accountName}
 </div>
 )}
 <div className="flex flex-wrap items-center gap-3 mb-1">
 <span
 className={`px-2 py-0.5 text-xs font-medium ${
 config.mode === 'test'
 ? 'bg-sf-warning-soft text-sf-warning'
 : 'bg-sf-success-soft text-sf-success'
 }`}
 >
 {t(`mode.${config.mode}`)}
 </span>
 <span className="font-mono text-xs text-sf-body">{config.key_prefix}****{config.key_last_4}</span>
 {config.permissions_verified && !needsStripeKeyRecheck(config) && (
 <span className="text-xs text-sf-success flex items-center gap-1">
 <CheckCircle2 className="w-3 h-3" />
 {t('verified')}
 </span>
 )}
 </div>
 <div className="text-xs text-sf-muted">
 {config.account_id && (
 <span>{t('account')}: {config.account_id}</span>
 )}
 {config.account_id && ' · '}
 {t('created')}: {formatAdminDate(config.created_at, locale, false)}
 {config.expires_at && (
 <span>
 {' · '}{t('rotationReminder')}: {formatAdminDate(config.expires_at, locale, false)}
 {new Date(config.expires_at) < new Date() && (
 <span className="ml-1 text-sf-warning font-medium">
 ({t('rotationOverdue', { defaultValue: 'overdue' })})
 </span>
 )}
 </span>
 )}
 </div>
 {config.key_prefix.startsWith('rk_') && (
 <StripeKeyPermissionCheck
 needsCheck={needsStripeKeyRecheck(config)}
 check={permissionChecks[config.id]}
 onCheck={confirmedWrites => handleRecheckPermissions(config.id, confirmedWrites)}
 t={t}
 />
 )}
 </div>
 ))}
 </div>
 <p className="text-xs text-sf-muted mt-3">
 {t('currentMethod.database.alternative')}
 </p>
 </div>
 </div>
 </div>
 )}

 {/* Action Buttons */}
 <div className="flex flex-wrap gap-3">
 <button
 onClick={() => setIsWizardOpen(true)}
 className="inline-flex items-center gap-2 px-4 py-2 bg-sf-accent-bg text-white font-medium hover:bg-sf-accent-hover transition-colors"
 >
 <Settings className="w-4 h-4" />
 {activeConfigs.length > 0 ? t('configureAnother') : t('configureButton')}
 </button>

 <a
 href="https://dashboard.stripe.com/settings/billing"
 target="_blank"
 rel="noopener noreferrer"
 className="inline-flex items-center gap-2 px-4 py-2 border-2 border-sf-border-medium text-sf-body font-medium hover:bg-sf-hover transition-colors"
 >
 {t('openDashboard')}
 <ExternalLink className="w-4 h-4" />
 </a>
 </div>

 {/* Info Box — only when not yet configured */}
 {keySource.activeSource === 'none' && (
 <div className="mt-6 bg-sf-raised p-4 border-2 border-sf-border-medium">
 <h4 className="text-sm font-medium text-sf-heading mb-2">
 {t('infoBox.title')}
 </h4>
 <ul className="text-sm text-sf-body space-y-1">
 <li>{t('infoBox.method1')}</li>
 <li>{t('infoBox.method2')}</li>
 <li className="text-xs text-sf-muted mt-2">
 {t('infoBox.footer')}
 </li>
 </ul>
 </div>
 )}
 </div>

{/* Webhook Endpoint */}
{role === 'platform_admin' && (
<div className="bg-sf-base border-2 border-sf-border-medium p-6">
   <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
     <div className="flex items-center gap-2">
       <Globe className="w-5 h-5 text-sf-accent" />
       <h4 className="text-base font-semibold text-sf-heading">{t('webhook.title')}</h4>
     </div>
     <a
       href="https://dashboard.stripe.com/webhooks"
       target="_blank"
       rel="noopener noreferrer"
       className="flex items-center gap-1.5 px-3 py-1.5 border border-sf-border-light text-sf-muted hover:text-sf-heading hover:bg-sf-hover transition-colors text-xs whitespace-nowrap"
     >
       {t('webhook.configure')}
       <ExternalLink className="w-3.5 h-3.5" />
     </a>
   </div>
   <p className="text-sm text-sf-body mb-4">{t('webhook.description')}</p>

   {/* Endpoint URL */}
   <div className="mb-3">
     <p className="text-xs text-sf-muted mb-1">{t('webhook.endpointLabel')}</p>
     <div className="flex items-center gap-2">
       <code className="min-w-0 flex-1 font-mono text-xs bg-sf-raised px-3 py-2 border border-sf-border-light text-sf-body truncate">
         {webhookUrl}
       </code>
       <button
         onClick={handleCopy}
         title={t('webhook.copy')}
         className="flex items-center gap-1.5 px-3 py-2 border border-sf-border-light text-sf-muted hover:text-sf-heading hover:bg-sf-hover transition-colors text-xs"
       >
         {copied ? <Check className="w-3.5 h-3.5 text-sf-success" /> : <Copy className="w-3.5 h-3.5" />}
         {copied ? t('webhook.copied') : t('webhook.copy')}
       </button>
     </div>
   </div>

   {/* API Version */}
   <div className="mb-3">
     <p className="text-xs text-sf-muted mb-1">{t('webhook.apiVersionLabel')}</p>
     <code className="font-mono text-xs bg-sf-raised px-3 py-2 border border-sf-border-light text-sf-body inline-block">
       {STRIPE_API_VERSION}
     </code>
   </div>

   {/* Events */}
   <div className="mb-3">
     <p className="text-xs text-sf-muted mb-1">{t('webhook.eventsLabel')}</p>
     <div data-testid="stripe-webhook-events" className="flex flex-wrap gap-1.5">
       {STRIPE_WEBHOOK_EVENTS.map((event) => (
         <code key={event} className="font-mono text-xs bg-sf-raised px-2 py-1 border border-sf-border-light text-sf-body">
           {event}
         </code>
       ))}
     </div>
   </div>

   {/* Registration status + action */}
   {keySource.activeSource !== 'none' && (
     <div className="pt-3 border-t border-sf-border-light">
       {isLocalUrl ? (
         <div className="space-y-2">
           <div className="flex items-start gap-2">
             <Info className="w-4 h-4 text-sf-muted flex-shrink-0 mt-0.5" />
             <p className="text-xs text-sf-muted">
               {t('webhook.localDevNotice')}{' '}
               <a
                 href="https://stripe.com/docs/webhooks#test-webhook"
                 target="_blank"
                 rel="noopener noreferrer"
                 className="underline hover:text-sf-body"
               >
                 Stripe CLI
               </a>
             </p>
           </div>
           <div className="ml-6 space-y-1.5">
             <p className="text-xs text-sf-muted font-medium">1. {t('webhook.localStep1')}</p>
             <code className="block break-all font-mono text-xs bg-sf-raised px-3 py-2 border border-sf-border-light text-sf-body select-all">
               stripe listen --forward-to {webhookUrl.replace(/^https?:\/\/[^/]+/, 'localhost:3000')}
             </code>
             <p className="text-xs text-sf-muted font-medium">2. {t('webhook.localStep2')}</p>
             <code className="block break-all font-mono text-xs bg-sf-raised px-3 py-2 border border-sf-border-light text-sf-body">
               STRIPE_WEBHOOK_SECRET=whsec_...
             </code>
           </div>
         </div>
       ) : (
         <>
           {webhookError && (
             <p className="text-xs text-red-500 mb-2 flex items-center gap-1">
               <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
               {webhookError}
             </p>
           )}
           <div className="flex flex-wrap items-center justify-between gap-3">
             <div className="flex items-center gap-2">
               {webhookInfo?.status === 'registered' ? (
                 <>
                   <CheckCircle2 className="w-4 h-4 text-sf-success flex-shrink-0" />
                   <span className="text-xs text-sf-body">
                     {t('webhook.registered')}
                     {webhookInfo.endpointId && (
                       <span className="ml-1 break-all font-mono text-sf-muted">{webhookInfo.endpointId}</span>
                     )}
                   </span>
                 </>
               ) : (
                 <>
                   <AlertCircle className="w-4 h-4 text-sf-warning flex-shrink-0" />
                   <span className="text-xs text-sf-body">{t(webhookInfo?.status === 'unknown' ? 'webhook.unknown' : 'webhook.notRegistered')}</span>
                 </>
               )}
             </div>
             <button
               onClick={handleRegisterWebhook}
               disabled={webhookRegistering}
               className="flex items-center gap-1.5 px-3 py-1.5 bg-sf-accent-bg text-white text-xs font-medium hover:bg-sf-accent-hover transition-colors disabled:opacity-50"
             >
               {webhookRegistering
                 ? t('webhook.registering')
                 : webhookInfo?.status === 'registered'
                 ? t('webhook.reRegister')
                 : t('webhook.createButton')}
             </button>
           </div>
         </>
       )}
     </div>
   )}
 </div>
)}

 {/* Wizard Modal */}
 {isWizardOpen && (
 <StripeConfigWizard
 onClose={() => setIsWizardOpen(false)}
 onComplete={() => {
 setIsWizardOpen(false)
 loadConfigs(true) // Reload configurations, invalidate account cache
 }}
 />
 )}
 </>
 )
}

/**
 * Restricted keys only: a warning when the key was not verified against the current permission
 * registry (or its last check found gaps), the wizard's permission review (Read result + Write
 * list to confirm) and the recheck button, which sends the ticked Write permissions.
 */
export function StripeKeyPermissionCheck({ needsCheck, check, onCheck, t }: {
  needsCheck: boolean
  check: PermissionCheckState | undefined
  onCheck: (confirmedWrites: string[]) => void
  t: ReturnType<typeof useTranslations<'settings.stripe'>>
}) {
  const [confirmedWrites, setConfirmedWrites] = useState<ReadonlySet<string>>(new Set())
  const result = check?.status === 'done' ? check.result : null
  return (
    <div className="mt-3 space-y-3" data-testid="stripe-key-permission-check">
      {needsCheck && (
        <div className="bg-sf-warning-soft border border-sf-warning/20 p-3" role="status">
          <p className="text-sm font-medium text-sf-heading mb-1 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-sf-warning flex-shrink-0" />
            {t('permissionCheck.title')}
          </p>
          <p className="text-xs text-sf-body">{t('permissionCheck.description')}</p>
        </div>
      )}
      {(needsCheck || result) && (
        <StripeKeyPermissionReview
          restricted
          result={result}
          confirmedWrites={confirmedWrites}
          onToggleWrite={id => setConfirmedWrites(prev => toggleConfirmedWrite(prev, id))}
        />
      )}
      {result?.allGranted && <p className="text-xs text-sf-success">{t('permissionCheck.granted')}</p>}
      {check?.status === 'failed' && <p className="text-xs text-sf-danger">{t('permissionCheck.failed')}</p>}
      <button
        type="button"
        onClick={() => onCheck([...confirmedWrites])}
        disabled={check?.status === 'checking'}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-sf-border-light text-sf-body text-xs font-medium hover:bg-sf-hover transition-colors disabled:opacity-50"
      >
        {check?.status === 'checking' ? t('permissionCheck.checking') : t('permissionCheck.button')}
      </button>
    </div>
  )
}
