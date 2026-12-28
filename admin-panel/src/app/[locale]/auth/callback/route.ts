import { createServerClient } from '@supabase/ssr'
import { NextRequest, NextResponse } from 'next/server'
import type { Session, AuthError, SupabaseClient, User } from '@supabase/supabase-js'
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import { isDemoMode } from '@/lib/demo-guard';
import { DisposableEmailService } from '@/lib/services/disposable-email'
import { resolveSafeRedirectPath } from '@/lib/validations/redirect'
import { getLoginReturnPath } from '@/lib/auth/magic-link-redirect'
import { buildSupabaseCookieOptions } from '@/lib/supabase/cookie-options'
import { claimFirstAdmin } from '@/lib/auth/first-admin'
import { takeGuestDetailsScreen } from '@/lib/services/guest-details'
import { claimPendingFreeGrants, productSlugHandledByRedirect, attachFreeGrantRequest } from '@/lib/services/pending-free-grants'
import { checkRateLimit } from '@/lib/rate-limiting'
import { DEVICE_BINDING_PARAM, deviceLinkMatch } from '@/lib/auth/magic-link/device-binding'
import { renderChangePendingPage, renderConfirmPage, renderContinuePage } from '@/lib/auth/magic-link/confirm-page'
import { emailLinkAccount, linkAccountEmail } from '@/lib/auth/magic-link/link-account'
import { readBodyWithByteLimit, ApiPayloadTooLargeError } from '@/lib/api/body-limit'
import { maskEmail } from '@/lib/utils/mask-email'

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
  /** 307 for a link opened by its own browser; 303 after a button press, which a successful sign-in answers with a page. */
  status: 307 | 303
}

/** A Supabase client that reads the request's cookies and collects any it sets on `cookieJar`. */
function callbackClient(request: NextRequest, cookieJar: NextResponse): SupabaseClient {
  return createServerClient(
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
            cookieJar.cookies.set({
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
}

interface FinishInput {
  request: NextRequest
  origin: string
  supabase: SupabaseClient
  cookieJar: NextResponse
  user: User
  redirectTo: string | null
  locale: string | null
  /** OAuth returns may name their destination in a cookie. */
  oauth: boolean
  status: 307 | 303
}

/** Sends a signed-in user on to the link's destination: the single place a sign-in ends. */
async function finishSignIn(input: FinishInput): Promise<NextResponse> {
  const { request, origin, supabase, cookieJar, user, redirectTo, locale, oauth, status } = input
  let returnPath = getLoginReturnPath(redirectTo)
  if (redirectTo === null && oauth) {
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

  // `sf_free_claim` is written only by the free-product form's external sign-in buttons. The return path cookie
  // is not enough: the login page fills it from its own address, which any site can link to.
  if (redirectTo === null && oauth && user.email) {
    redirectPath = await attachFreeGrantRequest(redirectPath, user.email, request.cookies.get('sf_free_claim')?.value)
  }

  // Free products requested by e-mail reach the user on any sign-in, not only
  // via the product-access link. The product that link grants is skipped so it
  // keeps its own success page. Durable checkout answers are read from the private store.
  await claimPendingFreeGrants({
    userClient: supabase,
    user,
    skipSlug: productSlugHandledByRedirect(redirectPath),
  })

  // Waiting guest order details are asked about once, on the way to the destination.
  if (await takeGuestDetailsScreen(supabase)) {
    const prefix = redirectPath.match(/^\/(en|pl)\//)?.[1] ?? (locale === 'pl' || locale === 'en' ? locale : null)
    redirectPath = `${prefix ? `/${prefix}` : ''}/auth/guest-details?next=${encodeURIComponent(redirectPath)}`
  }

  // A button press (303) is answered with a page that goes on by itself, see renderContinuePage.
  const destination = new URL(redirectPath, origin)
  const page = status === 303 ? renderContinuePage(pathLocale(request) ?? 'en', destination.href) : null
  const redirectResponse = page ? new NextResponse(page.body, page) : NextResponse.redirect(destination, status)
  cookieJar.cookies.getAll().forEach(cookie => {
    redirectResponse.cookies.set(cookie.name, cookie.value, cookie)
  })

  // Clear the OAuth redirect cookie if it was used
  if (request.cookies.get('sf_oauth_redirect')) {
    redirectResponse.cookies.set('sf_oauth_redirect', '', { path: '/', maxAge: 0 })
  }
  if (request.cookies.get('sf_free_claim')) {
    redirectResponse.cookies.set('sf_free_claim', '', { path: '/', maxAge: 0 })
  }

  return redirectResponse
}

/** Turns a code or one-time token into a session and sends the user on. */
async function completeSignIn(input: SignInInput): Promise<NextResponse> {
  const { request, origin, redirectTo, locale, code, tokenHash, type, status } = input
  const recoveryUrl = input.recoveryUrl
  // We need a temporary response to collect cookies during the auth process
  const cookieJar = NextResponse.next()
  const supabase = callbackClient(request, cookieJar)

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

  // An address change confirmed by one mailbox of two: accepted, and no session until the other one.
  if (!error && !session && tokenHash && type === 'email_change') {
    const page = renderChangePendingPage(recoveryUrl.pathname.startsWith('/pl/') ? 'pl' : 'en')
    return new NextResponse(page.body, page)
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

  await claimFirstAdmin(session.user.id)

  // Paid guest purchases are claimed by the on_auth_user_created trigger.
  return finishSignIn({ request, origin, supabase, cookieJar, user: session.user, redirectTo, locale, oauth: Boolean(code), status })
}

const MAX_FORM_BYTES = 8192
const TOKEN_HASH_PATTERN = /^[\w-]{10,200}$/

/**
 * Codes the login page explains for an email link that could not be used. `magic_link_invalid`: the
 * link or the button's form is malformed or came from another site (ask for a new link);
 * `magic_link_busy`: too many presses from this network, or the limiter is unavailable (the link is
 * still unused, try it again in a few minutes).
 */
type LinkRefusal = 'magic_link_invalid' | 'magic_link_busy'

function refuseLink(recoveryUrl: URL, code: LinkRefusal, status: 307 | 303): NextResponse {
  console.info(`[auth/callback] email link refused reason=${code}`)
  recoveryUrl.searchParams.set('error', code)
  return NextResponse.redirect(recoveryUrl, status)
}

/** A second token_hash or type would let one carried in the return address override the mail's own. */
function repeatsTokenParams(params: URLSearchParams): boolean {
  return params.getAll('token_hash').length > 1 || params.getAll('type').length > 1
}

/** Polish when the route was reached under /pl (the button page posts there for Polish links). */
function pathLocale(request: NextRequest): 'pl' | null {
  return /^\/pl(\/|$)/.test(request.nextUrl.pathname) ? 'pl' : null
}

/**
 * One slot of the limit for opening links. False past the limit and when the limiter is unavailable:
 * the caller then shows the sign-in button.
 */
async function mayOpenLink(userId?: string): Promise<boolean> {
  return (await checkRateLimit('auth_callback_open', 20, 15)) && (!userId || await checkRateLimit('auth_callback_open', 20, 15, userId))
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

  if (repeatsTokenParams(requestUrl.searchParams)) return refuseLink(recoveryUrl, 'magic_link_invalid', 307)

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

  // Auth limits the code exchange per server address, so one visitor must not use up everyone's share.
  if (code && !(await mayOpenLink())) return refuseLink(recoveryUrl, 'magic_link_busy', 307)

  if (!code && tokenHash) {
    // A token the button could never use goes straight to the error page with a new-link form (UX-11).
    if (!TOKEN_HASH_PATTERN.test(tokenHash)) return refuseLink(recoveryUrl, 'magic_link_invalid', 307)
    // Only the browser that asked for the link may spend the token on a GET; everyone else gets a button.
    const match = deviceLinkMatch(requestUrl.searchParams.get(DEVICE_BINDING_PARAM), request.headers)
    const boundOpen = match === 'bound' && await mayOpenLink()
    if (!boundOpen) {
      // A buyer already signed in here as the link's own account (mail sent by the server, e.g. license or
      // transfer) goes on to the destination, as does any session when the token was used or replaced; the
      // token stays unused (UX-6). A session of ANOTHER account, or one whose link account cannot be read,
      // gets the button with a note naming the current account and, when readable, the link's account: the
      // press signs in the link's account (W467v-3). A scanner has no session, so it still gets the button.
      const cookieJar = NextResponse.next()
      const supabase = callbackClient(request, cookieJar)
      const { data: current } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }))
      const readable = current.user !== null && match !== 'bound' && await mayOpenLink(current.user.id)
      const account = !current.user ? null : readable ? await emailLinkAccount(tokenHash) : { status: 'unknown' as const }
      const sameAccount = account !== null && (account.status === 'none' || (account.status === 'owner' && account.userId === current.user?.id))
      const session = !current.user ? '' : sameAccount ? ' session=existing' : ` session=other account=${account?.status}`
      console.info(`[auth/callback] email link device=unbound reason=${match === 'bound' ? 'limited' : match}${session}`)
      // An address change is approved only by spending its token, so a session never stands in for it.
      const approval = type === 'email_change'
      if (current.user && sameAccount && !approval) return finishSignIn({ request, origin, supabase, cookieJar, user: current.user, redirectTo, locale, oauth: false, status: 307 })
      const fields = { token_hash: tokenHash, type: requestUrl.searchParams.get('type') ?? undefined, redirect_to: redirectTo ?? undefined, locale: locale ?? undefined }
      const pageLocale = linkLocale === 'pl' || (!linkLocale && /^\/pl(\/|$)/.test(requestUrl.pathname)) ? 'pl' : 'en'
      // Whoever holds the token can sign in to that account, so naming it discloses nothing new. A visitor
      // who is not signed in sees it masked: enough to tell their own address from a stranger's.
      let linkEmail = current.user && account?.status === 'owner' ? await linkAccountEmail(account.userId) : undefined
      // Its own limit: scanners opening mail must not use up the slots of the browser that may open its link.
      if (!current.user && match !== 'bound' && await checkRateLimit('auth_callback_name', 20, 15)) {
        const owner = await emailLinkAccount(tokenHash)
        const address = owner.status === 'owner' ? await linkAccountEmail(owner.userId) : undefined
        linkEmail = address ? maskEmail(address) : undefined
      }
      return renderConfirmPage(pageLocale, fields, request.headers.get('x-csp-nonce') ?? undefined, sameAccount && approval ? undefined : current.user?.email ?? undefined, sameAccount && approval ? undefined : linkEmail)
    }
    console.info('[auth/callback] email link device=bound')
  }

  return completeSignIn({ request, origin, recoveryUrl, redirectTo, locale, code: code ?? undefined, tokenHash: tokenHash ?? undefined, type, status: 307 })
}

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

  // Every refusal returns to the login page with a code and a new-link form, never raw JSON.
  const pageRecovery = loginPageUrl(pathLocale(request), origin)

  // A cross-site form must not spend a victim's token or sign them in: same-origin only.
  const claimedOrigin = request.headers.get('origin')
  const sameOrigin = claimedOrigin !== null ? claimedOrigin === origin : request.headers.get('sec-fetch-site') === 'same-origin'
  if (!sameOrigin) return refuseLink(pageRecovery, 'magic_link_invalid', 303)

  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
    return refuseLink(pageRecovery, 'magic_link_invalid', 303)
  }
  let body: string
  try {
    body = await readBodyWithByteLimit(request, MAX_FORM_BYTES)
  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) return refuseLink(pageRecovery, 'magic_link_invalid', 303)
    throw error
  }
  const form = new URLSearchParams(body)
  if (repeatsTokenParams(form)) return refuseLink(pageRecovery, 'magic_link_invalid', 303)
  const redirectTo = form.get('redirect_to')
  const locale = form.get('locale') ?? pathLocale(request)
  // From here the refusal keeps the link's language and destination.
  const { recoveryUrl } = linkContext(redirectTo, locale, origin)

  // checkRateLimit is false past the limit and when the limiter is unavailable (fail-closed).
  if (!(await checkRateLimit('auth_callback_confirm', 10, 15))) return refuseLink(recoveryUrl, 'magic_link_busy', 303)

  const tokenHash = form.get('token_hash')
  if (!tokenHash || !TOKEN_HASH_PATTERN.test(tokenHash)) return refuseLink(recoveryUrl, 'magic_link_invalid', 303)
  return completeSignIn({ request, origin, recoveryUrl, redirectTo, locale, tokenHash, type: parseOtpType(form.get('type')), status: 303 })
}
