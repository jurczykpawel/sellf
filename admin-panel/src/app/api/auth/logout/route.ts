// app/api/auth/logout/route.ts
// Logout endpoint — POST only (GET removed to prevent logout CSRF via link/image injection)

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isSafeRedirectUrl } from '@/lib/validations/redirect';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { isSessionWriteAllowed } from '@/lib/security/session-write-guard';

/**
 * Validate return URL using the shared isSafeRedirectUrl function.
 * Returns '/' as safe default if URL is invalid.
 */
function validateReturnUrl(url: unknown): string {
  if (typeof url !== 'string' || !url) return '/';
  try {
    const decoded = decodeURIComponent(url).trim();
    return isSafeRedirectUrl(decoded) ? decoded : '/';
  } catch {
    return '/';
  }
}

function clearSupabaseCookies(response: NextResponse, request: NextRequest): void {
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith('sb-')) {
      response.cookies.set(cookie.name, '', { path: '/', maxAge: 0 });
    }
  }
}

export async function POST(request: NextRequest) {
  if (!isSessionWriteAllowed(request)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }
  try {
    const supabase = await createClient();

    // The session ends first: nothing in the request body can keep it alive.
    // A failed sign-out keeps the session, so it is tried once more.
    let { error } = await supabase.auth.signOut();
    if (error) ({ error } = await supabase.auth.signOut());
    if (error) {
      console.error('[logout] signOut error:', error);
    }

    let body: { returnUrl?: unknown } | null = null;
    try {
      body = await readJsonBody(request);
    } catch (err) {
      if (err instanceof ApiPayloadTooLargeError) {
        const response = NextResponse.json({ success: false, error: 'Request body too large' }, { status: 413 });
        clearSupabaseCookies(response, request);
        return response;
      }
    }

    const returnUrl = validateReturnUrl(body?.returnUrl);
    const response = NextResponse.json({
      success: !error,
      redirectUrl: error && returnUrl === '/login' ? '/login?error=server_signout_failed' : returnUrl,
      ...(error ? { error: error.message } : {}),
    });
    clearSupabaseCookies(response, request);
    return response;

  } catch (error) {
    console.error('[logout] unexpected error:', error);
    const response = NextResponse.json({ success: false, redirectUrl: '/' });
    clearSupabaseCookies(response, request);
    return response;
  }
}
