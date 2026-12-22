'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { isValidEmailFormat } from '@/lib/validations/custom-checkout-fields'
import { submitMagicLink, magicLinkRetryAt } from '@/lib/auth/magic-link/submit'
import CaptchaWidget from '@/components/captcha/CaptchaWidget'
import { useCaptcha } from '@/hooks/useCaptcha'
import TermsCheckbox from '@/components/TermsCheckbox'
import { useConfig } from '@/components/providers/config-provider'
import { createClient } from '@/lib/supabase/client'
import { OAuthIconButtons, signInWithOAuth } from '@/components/OAuthIconButtons'
import type { OAuthProvider } from '@/components/OAuthIconButtons'

/**
 * Login form component that handles magic link authentication
 * Demo uses passwords; test mode also offers the standard magic-link flow.
 */
export default function LoginForm({ redirectTo, onMagicLinkSent }: { redirectTo?: string; onMagicLinkSent?: () => void }) {
  const { demoMode, passwordLoginEnabled, oauthProviders } = useConfig()
  const magicLinkEnabled = !demoMode
  const [email, setEmail] = useState(demoMode ? 'demo@sellf.app' : '')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [password, setPassword] = useState(demoMode ? 'demo123' : '')
  const [isLoading, setIsLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [sentEmail, setSentEmail] = useState(false)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const captcha = useCaptcha()
  const tDemo = useTranslations('demo');
  const t = useTranslations()
  const locale = useLocale()

  const handleOAuthSignIn = async (provider: OAuthProvider) => {
    if (!termsAccepted) {
      setMessage(t('compliance.pleaseAcceptTerms'))
      return
    }
    if (redirectTo) {
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `sf_oauth_redirect=${encodeURIComponent(redirectTo)}; path=/; max-age=300; SameSite=Lax${secure}`;
      // Signing in here is no claim of a product clicked earlier.
      document.cookie = `sf_free_claim=; path=/; max-age=0; SameSite=Lax${secure}`;
    }
    await signInWithOAuth(provider, `${window.location.origin}/auth/callback`)
  }

  const handleSubmit = async (e: React.SyntheticEvent, useMagicLink = !passwordLoginEnabled) => {
    e.preventDefault()
    const emailProblem = email.trim().length > 254 ? t('auth.emailTooLong') : !isValidEmailFormat(email) ? t('auth.invalidEmail') : null
    setEmailError(emailProblem)
    if (emailProblem) { document.getElementById('email')?.focus(); return }
    if (useMagicLink) {
      if (!magicLinkEnabled) return
      const emailInput = e.currentTarget.closest('form')?.querySelector<HTMLInputElement>('#email')
      if (!emailInput?.reportValidity()) return
    }
    setIsLoading(true)
    setMessage('')

    try {
      // Password login mode (demo or E2E): skip captcha & terms
      if (passwordLoginEnabled && !useMagicLink) {
        const supabase = await createClient()
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        })

        if (error) {
          setMessage(error.code === 'email_not_confirmed' ? t('auth.emailNotConfirmedMessage') : t('auth.passwordLoginFailed'))
        }
        // On success, AuthContext will detect user and redirect
        setIsLoading(false)
        return
      }

      // Check if terms are accepted
      if (!termsAccepted) {
        setMessage(t('compliance.pleaseAcceptTerms'))
        setIsLoading(false)
        return
      }

      const result = await submitMagicLink({ email, captcha, flow: 'login', locale, ...(redirectTo ? { redirectTo } : {}) })

      if (!result.ok) {
        const message =
          result.reason === 'demo_mode'
            ? tDemo('authBlocked')
            : result.reason === 'captcha_missing'
              ? t('compliance.securityVerificationRequired')
              : result.reason === 'invalid_email'
                ? t('auth.disposableEmailBlocked')
                : result.reason === 'address_rate_limited'
                  ? t('auth.magicLinkAddressRateLimit', { time: magicLinkRetryAt(result.retryAfterSeconds, locale) })
                : result.reason === 'rate_limited'
                  ? t('auth.magicLinkRateLimit')
                  : t('auth.loginFailed')
        setMessage(message)
        setSentEmail(false)
      } else {
        setSentEmail(true)
        onMagicLinkSent?.()
        setMessage(t('productView.checkEmailForMagicLink'))
      }
    } catch {
      setMessage(t('common.error'))
      setSentEmail(false)
    } finally {
      setIsLoading(false)
    }
  }

  const hasOAuth = !passwordLoginEnabled && oauthProviders.length > 0

  // Form display before email is sent
  const renderLoginForm = () => (
    <form onSubmit={(e) => handleSubmit(e)} className="space-y-5">
      <div>
        <label htmlFor="email" className="block text-sm font-medium text-sf-heading mb-2">
          {t('auth.email')}
        </label>
        <input
          id="email"
          type="email"
          maxLength={254}
          aria-invalid={Boolean(emailError)}
          aria-describedby={emailError ? 'login-email-error' : undefined}
          value={email}
          onChange={(e) => { setEmail(e.target.value); setEmailError(null) }}
          required
          className={`w-full px-4 py-3 bg-sf-float border rounded-xl text-sf-heading placeholder-sf-muted focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent transition-all ${emailError ? 'border-sf-danger' : 'border-sf-border'}`}
          placeholder={demoMode ? 'demo@sellf.app' : (passwordLoginEnabled ? '' : t('auth.emailPlaceholder'))}
        />
        {emailError && <p id="login-email-error" role="alert" className="mt-1 text-xs text-sf-danger">{emailError}</p>}
      </div>

      {demoMode && <p className="text-sm text-sf-muted">{tDemo('authBlocked')}</p>}

      {/* Password field - demo/E2E mode only */}
      {passwordLoginEnabled && (
        <div>
          <label htmlFor="password" className="block text-sm font-medium text-sf-heading mb-2">
            {t('auth.password')}
          </label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="w-full px-4 py-3 bg-sf-float border border-sf-border rounded-xl text-sf-heading placeholder-sf-muted focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent transition-all"
            placeholder={t('auth.passwordEntryPlaceholder')}
          />
        </div>
      )}

      {/* Terms checkbox */}
      {magicLinkEnabled && (
        <TermsCheckbox checked={termsAccepted} onChange={setTermsAccepted} required={!passwordLoginEnabled} />
      )}

      {/* Magic link button */}
      <button
        type="submit"
        disabled={isLoading || (!passwordLoginEnabled && captcha.isLoading)}
        className="w-full py-3 px-4 bg-sf-accent-bg hover:bg-sf-accent-hover text-white font-semibold rounded-full shadow-[var(--sf-shadow-accent)] hover:shadow-[0_6px_40px_-4px_var(--sf-accent-glow)] focus:outline-none focus:ring-2 focus:ring-sf-accent focus:ring-offset-2 focus:ring-offset-sf-deep transition-[background-color,box-shadow] duration-200 disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98]"
      >
        {isLoading || (!passwordLoginEnabled && captcha.isLoading) ? (
          <div className="flex items-center justify-center">
            <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            {!passwordLoginEnabled && captcha.isLoading ? t('security.verifying') : (passwordLoginEnabled ? t('auth.signingIn') : t('productView.sendingMagicLink'))}
          </div>
        ) : (
          passwordLoginEnabled ? t('auth.signIn') : t('auth.sendMagicLink')
        )}
      </button>

      {passwordLoginEnabled && magicLinkEnabled && (
        <button
          type="button"
          onClick={(e) => handleSubmit(e, true)}
          disabled={isLoading || captcha.isLoading}
          className="w-full py-3 px-4 text-sf-heading font-semibold rounded-full border border-sf-border hover:border-sf-border-accent focus-visible:ring-2 focus-visible:ring-sf-accent disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t('auth.emailSignInLink')}
        </button>
      )}

      {/* OAuth divider + icons */}
      {hasOAuth && (
        <div>
          <div className="relative my-1">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-sf-border" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-sf-raised/80 px-3 text-sf-muted">{t('auth.orContinueWith')}</span>
            </div>
          </div>
          <div className="flex justify-center gap-3 mt-3">
            <OAuthIconButtons providers={oauthProviders} onSignIn={handleOAuthSignIn} disabled={isLoading} />
          </div>
        </div>
      )}

      {/* Captcha for the magic-link flow */}
      {magicLinkEnabled && (
        <CaptchaWidget
          onVerify={captcha.onVerify}
          onError={captcha.onError}
          onTimeout={captcha.onTimeout}
          resetTrigger={captcha.resetTrigger}
        />
      )}

      {message && !sentEmail && (
        <div role="alert" className="p-4 rounded-xl text-sm bg-sf-danger-soft text-sf-danger border border-sf-danger/20">
          {message}
        </div>
      )}
    </form>
  )

  // Success message after email is sent
  const renderSuccessMessage = () => {
    // Function to get email provider info
    const getEmailProviderInfo = (email: string): { name: string; domains: string[]; url: string; color: string } | null => {
      const domain = email.split('@')[1]?.toLowerCase()
      
      const providers = [
        {
          name: 'Gmail',
          domains: ['gmail.com', 'googlemail.com'],
          url: 'https://mail.google.com',
          color: 'from-red-500 to-red-600'
        },
        {
          name: 'Outlook',
          domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
          url: 'https://outlook.live.com',
          color: 'from-blue-500 to-blue-600'
        },
        {
          name: 'Yahoo',
          domains: ['yahoo.com', 'yahoo.co.uk', 'yahoo.de', 'yahoo.fr', 'ymail.com'],
          url: 'https://mail.yahoo.com',
          color: 'from-purple-500 to-purple-600'
        },
        {
          name: 'Apple Mail',
          domains: ['icloud.com', 'me.com', 'mac.com'],
          url: 'https://www.icloud.com/mail',
          color: 'from-gray-600 to-gray-700'
        },
        {
          name: 'Proton',
          domains: ['protonmail.com', 'proton.me'],
          url: 'https://mail.proton.me',
          color: 'from-indigo-500 to-indigo-600'
        }
      ]
      
      for (const provider of providers) {
        if (provider.domains.includes(domain)) {
          return provider
        }
      }
      
      // No fallback - return null for unsupported domains
      return null
    }

    const emailProvider = getEmailProviderInfo(email)
    
    return (
      <div className="text-center space-y-6">
        <div className="flex justify-center">
          <svg className="w-16 h-16 text-sf-success" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
          </svg>
        </div>
        
        <div className="p-4 rounded-xl text-sm bg-sf-success-soft text-sf-success border border-sf-success/20">
          {message}
        </div>
        
        <div className="text-sf-body text-sm space-y-3">
          <p>{t('productView.checkEmailAtForMagicLink', { email })}</p>
          <p>{t('auth.clickLinkToSignIn')}</p>
        </div>

        {/* Email Provider Buttons */}
        <div className="space-y-3">
          {emailProvider && (
            <button
              onClick={() => window.open(emailProvider.url, '_blank')}
              className="w-full py-3 px-4 bg-sf-accent-bg hover:bg-sf-accent-hover text-white font-semibold rounded-full shadow-[var(--sf-shadow-accent)] transition-colors duration-200 flex items-center justify-center space-x-2 active:scale-[0.98]"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              <span>{t('auth.openEmailProvider', { provider: emailProvider.name })}</span>
            </button>
          )}
          
          <button
            onClick={() => {
              setSentEmail(false)
              setMessage('')
              setEmail('')
              setTermsAccepted(false)
              captcha.reset()
            }}
            className="w-full py-2 px-4 bg-sf-float text-sf-body font-medium rounded-full border border-sf-border hover:border-sf-border-accent transition-[border-color] duration-200"
          >
            {t('auth.backToLogin')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="bg-sf-raised/80 rounded-2xl p-8 shadow-[var(--sf-shadow-accent)] border border-sf-border">
      {!sentEmail ? renderLoginForm() : renderSuccessMessage()}
    </div>
  )
}
