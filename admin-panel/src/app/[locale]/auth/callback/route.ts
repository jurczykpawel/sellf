import { createServerClient } from '@supabase/ssr'
import { NextRequest, NextResponse } from 'next/server'
import type { Session, AuthError } from '@supabase/supabase-js'
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import { isDemoMode } from '@/lib/demo-guard';
import { DisposableEmailService } from '@/lib/services/disposable-email'
import { resolveSafeRedirectPath } from '@/lib/validations/redirect'
import { getLoginReturnPath } from '@/lib/auth/magic-link-redirect'
import { buildSupabaseCookieOptions } from '@/lib/supabase/cookie-options'
import { claimPendingFreeGrants, productSlugHandledByRedirect } from '@/lib/services/pending-free-grants'
import { checkRateLimit } from '@/lib/rate-limiting'
import { DEVICE_BINDING_PARAM, DEVICE_COOKIE, linkMatchesDevice } from '@/lib/auth/magic-link/device-binding'
import { renderConfirmPage } from '@/lib/auth/magic-link/confirm-page'
import { readBodyWithByteLimit, ApiPayloadTooLargeError } from '@/lib/api/body-limit'

/**
 * Auth callback handler for Supabase magic links
 * 
 * This route handles the callback from Supabase auth when users click 
 * the magic link sent to their email. It exchanges the code for a session
 * and redirects the user to the dashboard.
 */
const SUPPORTED_OTP_TYPES = ['magiclink', 'recovery', 'invite', 'email_change', 'signup'] as const
type SupportedOtpType = (typeof SUPPORTED_OTP_TYPES)[number]

/**
 * Login page in the link's language. An explicit /en prefix pins English too: next-intl turns
 * /en/login into /login and stores NEXT_LOCALE=en, so a Polish browser setting cannot switch it.
 */
function loginPageUrl(locale: string | null, origin: string): URL {
  return new URL(locale === 'pl' || locale === 'en' ? `/${locale}/login` : '/login', origin)
}

function parseOtpType(raw: string | null): SupportedOtpType {
  return (SUPPORTED_OTP_TYPES as readonly string[]).includes(raw ?? '')
    ? (raw as SupportedOtpType)
    : 'magiclink'
}

/** The link's language and the login page to return to when it fails; set from the validated return path. */
function linkContext(redirectTo: string | null, locale: string | null, origin: string) {
  const recoveryPath = getLoginReturnPath(redirectTo)
  const linkLocale = recoveryPath?.match(/^\/(en|pl)\//)?.[1] ?? locale
  const recoveryUrl = loginPageUrl(linkLocale, origin)
  if (recoveryPath) recoveryUrl.searchParams.set('redirect_to', recoveryPath)
  return { linkLocale, recoveryUrl }
}

interface SignInInput {
  request: NextRequest
  origin: string
  recoveryUrl: URL
  redirectTo: string | null
  locale: string | null
  /** The OAuth/PKCE `code` (GET only) or the email link's `token_hash` and `type`. */
  code?: string
  tokenHash?: string
  type: SupportedOtpType
  /** 307 for a link opened by its own browser, 303 after a button press. */
  status: 307 | 303
}

/** Turns a code or one-time token into a session and sends the user on: the single place a sign-in ends. */
async function completeSignIn(input: SignInInput): Promise<NextResponse> {
  const { request, origin, redirectTo, locale, code, tokenHash, type, status } = input
  const recoveryUrl = input.recoveryUrl
  // We need a temporary response to collect cookies during the auth process
  const tempResponse = NextResponse.next()

  const supabase = createServerClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
          // Cookie flags centralized — see buildSupabaseCookieOptions.
          const isProduction = process.env.NODE_ENV === 'production'
          cookiesToSet.forEach(({ name, value, options }) => {
            tempResponse.cookies.set({
              name,
              value,
              ...options,
              ...buildSupabaseCookieOptions({ isProduction, callerOptions: options }),
            })
          })
        },
      },
    }
  )

  let session: Session | null = null;
  let error: AuthError | null = null;

  if (code) {
    // PKCE flow - exchange code for session
    const oauthResponse = await supabase.auth.exchangeCodeForSession(code);
    session = oauthResponse.data.session;
    error = oauthResponse.error;
  } else if (tokenHash) {
    // Token hash flow (from custom email templates)
    const otpResponse = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    session = otpResponse.data.session;
    error = otpResponse.error;
  }

  if (error || !session) {
    const expired = tokenHash || error?.code === 'otp_expired' || error?.code === 'flow_state_expired';
    recoveryUrl.searchParams.set('error', expired ? 'magic_link_expired' : 'session_lost')
    return NextResponse.redirect(recoveryUrl, status)
  }

  // Validate email for disposable domains (security check)
  const userEmail = session.user?.email;
  if (userEmail) {
    try {
      const emailValidation = await DisposableEmailService.validateEmail(userEmail);
      if (!emailValidation.isValid) {
        // Sign out the user immediately
        await supabase.auth.signOut();
        recoveryUrl.searchParams.set('error', 'disposable_email');
        return NextResponse.redirect(recoveryUrl, status);
      }
    } catch (error) {
      console.error('Email validation error in auth callback:', error);
      // Don't block auth on validation service errors, just log
    }
  }

  // Paid guest purchases are claimed by the on_auth_user_created trigger.

  let returnPath = getLoginReturnPath(redirectTo)
  if (redirectTo === null && code) {
    const oauthRedirectCookie = request.cookies.get('sf_oauth_redirect')?.value
    returnPath = getLoginReturnPath(oauthRedirectCookie)
  }
  let redirectPath = returnPath ? resolveSafeRedirectPath(returnPath, origin) : null
  if (!redirectPath) {
    try {
      const { data: isAdmin } = await supabase.rpc('is_admin')
      redirectPath = isAdmin ? '/dashboard' : '/my-products'
    } catch {
      redirectPath = '/my-products'
    }
    if (locale === 'pl' || locale === 'en') redirectPath = `/${locale}${redirectPath}`
  }

  // Free products requested by e-mail reach the user on any sign-in, not only
  // via the product-access link. The product that link grants is skipped so it
  // keeps its own success page. Durable checkout answers are read from the private store.
  await claimPendingFreeGrants({
    userClient: supabase,
    user: session.user,
    skipSlug: productSlugHandledByRedirect(redirectPath),
  })

  // Create redirect response and transfer auth cookies
  const redirectResponse = NextResponse.redirect(new URL(redirectPath, origin), status)
  tempResponse.cookies.getAll().forEach(cookie => {
    redirectResponse.cookies.set(cookie.name, cookie.value, cookie)
  })

  // Clear the OAuth redirect cookie if it was used
  if (request.cookies.get('sf_oauth_redirect')) {
    redirectResponse.cookies.set('sf_oauth_redirect', '', { path: '/', maxAge: 0 })
  }

  return redirectResponse
}

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url)
  const code = requestUrl.searchParams.get('code')
  const tokenHash = requestUrl.searchParams.get('token_hash')
  const type = parseOtpType(requestUrl.searchParams.get('type'))
  const redirectTo = requestUrl.searchParams.get('redirect_to')
  const locale = requestUrl.searchParams.get('locale')

  // Resolve a configured origin, never attacker-controlled Host headers.
  const origin = getCanonicalOriginOrNull();
  if (!origin) {
    console.error('[auth/callback] SITE_URL is not configured')
    return NextResponse.json(
      { error: 'Server configuration error' },
      { status: 500 },
    )
  }

  // A failed link returns to the login page in the language it was sent in: the validated return
  // path's prefix, else the `locale` marker the link generator adds; only supported locales are used.
  const { linkLocale, recoveryUrl } = linkContext(redirectTo, locale, origin)

  if (isDemoMode()) {
    const demoUrl = loginPageUrl(linkLocale, origin)
    demoUrl.searchParams.set('error', 'demo_mode')
    return NextResponse.redirect(demoUrl);
  }

  // Upstream error from Supabase verify or OAuth provider.
  // Distinguish magic link expiry (common UX pitfall: clicking link in different browser)
  // from genuine OAuth failures (user denied access, provider error).
  const oauthError = requestUrl.searchParams.get('error')
  if (oauthError) {
    const errorCode = requestUrl.searchParams.get('error_code')
    recoveryUrl.searchParams.set('error', errorCode === 'otp_expired' ? 'magic_link_expired' : 'oauth_failed')
    return NextResponse.redirect(recoveryUrl)
  }

  // Check if we have code or token_hash parameter
  if (!code && !tokenHash) {
    return NextResponse.redirect(recoveryUrl)
  }

  if (!code && tokenHash) {
    // Only the browser that asked for the link may spend the token on a GET; everyone else gets a button.
    const binding = requestUrl.searchParams.get(DEVICE_BINDING_PARAM)
    const deviceCookie = request.cookies.get(DEVICE_COOKIE)?.value
    if (!linkMatchesDevice(binding, deviceCookie)) {
      const reason = !binding ? 'no_binding' : !deviceCookie ? 'no_cookie' : 'mismatch'
      console.info(`[auth/callback] email link device=unbound reason=${reason}`)
      const fields = { token_hash: tokenHash, type: requestUrl.searchParams.get('type') ?? undefined, redirect_to: redirectTo ?? undefined, locale: locale ?? undefined }
      return renderConfirmPage(linkLocale === 'pl' || (!linkLocale && /^\/pl(\/|$)/.test(requestUrl.pathname)) ? 'pl' : 'en', fields)
    }
    console.info('[auth/callback] email link device=bound')
  }

  return completeSignIn({ request, origin, recoveryUrl, redirectTo, locale, code: code ?? undefined, tokenHash: tokenHash ?? undefined, type, status: 307 })
}

const MAX_FORM_BYTES = 8192
const TOKEN_HASH_PATTERN = /^[\w-]{10,200}$/

/** The sign-in button of an unbound link: the same sign-in as a bound GET, started by a same-origin form post. */
export async function POST(request: NextRequest) {
  const origin = getCanonicalOriginOrNull();
  if (!origin) {
    console.error('[auth/callback] SITE_URL is not configured')
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
  }
  if (isDemoMode()) {
    const demoUrl = loginPageUrl(null, origin)
    demoUrl.searchParams.set('error', 'demo_mode')
    return NextResponse.redirect(demoUrl, 303)
  }

  // A cross-site form must not spend a victim's token or sign them in: same-origin only.
  const claimedOrigin = request.headers.get('origin')
  const sameOrigin = claimedOrigin !== null ? claimedOrigin === origin : request.headers.get('sec-fetch-site') === 'same-origin'
  if (!sameOrigin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  if (!(await checkRateLimit('auth_callback_confirm', 10, 15))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  let body: string
  try {
    body = await readBodyWithByteLimit(request, MAX_FORM_BYTES)
  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) return NextResponse.json({ error: 'Request body too large' }, { status: 413 })
    throw error
  }
  const form = new URLSearchParams(body)
  const tokenHash = form.get('token_hash')
  if (!tokenHash || !TOKEN_HASH_PATTERN.test(tokenHash)) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  const redirectTo = form.get('redirect_to')
  const locale = form.get('locale')
  const { recoveryUrl } = linkContext(redirectTo, locale, origin)
  return completeSignIn({ request, origin, recoveryUrl, redirectTo, locale, tokenHash, type: parseOtpType(form.get('type')), status: 303 })
}
