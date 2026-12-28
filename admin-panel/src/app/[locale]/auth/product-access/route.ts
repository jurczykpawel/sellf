import { redirect } from 'next/navigation';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveSafeRedirectPath } from '@/lib/validations/redirect';
import { isInternalHostname } from '@/lib/security/internal-hostname';
import { grantFreeProductAccess } from '@/lib/services/free-product-access';
import { claimEventRegistration } from '@/lib/services/free-event-order';
import { claimFreeAttribution } from '@/lib/attribution/store';
import { loadProductContentConfig } from '@/lib/services/product-content-config';
import { getMaintenanceState } from '@/lib/maintenance/state';
import { buildMaintenanceResponse } from '@/lib/maintenance/response';

/**
 * Product Access Route
 *
 * Handles the magic link callback after a user claims a free product.
 * Flow: FreeProductForm -> magic link email -> /auth/callback -> this route
 *
 * New access is given only with the request saved for this link (`free_grant`), which the form stored
 * before the visitor left to sign in. Without it the visitor claims on the product page.
 *
 * During maintenance a NEW free grant is refused with the 503 maintenance page; a link carrying a
 * request recorded before the break (free_grant) still completes (@see lib/maintenance/guard.ts).
 *
 * Query params:
 *   product    - product slug (required)
 *   return_url - override redirect target (validated for safety)
 *   success_url - OTO/funnel success URL passthrough
 */

function safeRedirect(url: string, returnUrl?: string | null) {
  const destination = returnUrl ? resolveSafeRedirectPath(returnUrl) : null;
  redirect(destination ?? url);
}

export async function GET(request: Request) {
  const { searchParams, pathname } = new URL(request.url);
  const requestedLocale = pathname.split('/')[1];
  const prefix = requestedLocale === 'pl' || requestedLocale === 'en' ? `/${requestedLocale}` : '';
  const slug = searchParams.get('product');
  const returnUrl = searchParams.get('return_url');
  const successUrl = searchParams.get('success_url');
  const grantRequestId = searchParams.get('free_grant') ?? undefined;
  if (grantRequestId && !z.string().uuid().safeParse(grantRequestId).success) return safeRedirect('/');
  const rawCoupon = searchParams.get('coupon');
  const couponCode = rawCoupon && rawCoupon.trim().length > 0
    ? rawCoupon.trim().toUpperCase()
    : null;

  if (!slug) {
    safeRedirect('/');
    return;
  }

  // Build product URL once - used for all fallback redirects
  const prodUrl = `${prefix}/p/${slug}`;
  const statusUrl = `${prefix}/p/${slug}/payment-status`;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    safeRedirect(prodUrl, returnUrl);
    return;
  }

  try {
    // Single product fetch (avoids redundant query).
    // Eligibility (price=0 / PWYW-free / full-discount coupon) is decided inside
    // the unified grant RPC, so this route only needs product + access state.
    const { data: product } = await supabase
      .from('products')
      .select('id, is_active, archived_at, content_delivery_type, event_mode')
      .eq('slug', slug)
      .single();

    if (!product) {
      safeRedirect('/', returnUrl);
      return;
    }

    // A saved event registration is claimed here, also by a buyer who holds another date of the product.
    if (product.event_mode && grantRequestId) {
      const claimed = await claimEventRegistration(createAdminClient(), { userId: user.id, email: user.email ?? '', productId: product.id, requestId: grantRequestId });
      if (!claimed.ok) {
        console.error(`[ProductAccess] Event registration refused: ${claimed.error}`);
        // The checkout page says why and offers another date.
        const notice = claimed.error === 'sold_out' || claimed.error === 'event_price_changed' ? claimed.error : 'request_unavailable';
        safeRedirect(`${prefix}/checkout/${slug}?event_notice=${notice}`, returnUrl);
        return;
      }
      safeRedirect(statusUrl, returnUrl);
      return;
    }

    // Check existing access
    const { data: existingAccess } = await supabase
      .from('user_product_access')
      .select('access_expires_at')
      .eq('user_id', user.id)
      .eq('product_id', product.id)
      .maybeSingle();

    // No access yet — delegate to the service. It decides eligibility + validates
    // the coupon (if any) + records the redemption + generates OTO, all atomically.
    const holdsAccess = !!existingAccess
      && (!existingAccess.access_expires_at || new Date(existingAccess.access_expires_at) > new Date());
    if (!holdsAccess) {
      if (!product.is_active) {
        // Ended access to an archived product is shown on its page; an inactive product is not.
        safeRedirect(existingAccess && product.archived_at ? prodUrl : '/', returnUrl);
        return;
      }
      if (!grantRequestId) {
        const maintenance = await getMaintenanceState();
        if (maintenance) return buildMaintenanceResponse(new NextRequest(request), 'page', maintenance);
        safeRedirect(prodUrl, returnUrl);
        return;
      }

      const adminClient = createAdminClient();
      const result = await grantFreeProductAccess(supabase, adminClient, {
        product: { id: product.id, slug },
        user: { id: user.id, email: user.email ?? '' },
        couponCode: couponCode ?? undefined,
        grantRequestId,
        ...(requestedLocale === 'pl' || requestedLocale === 'en' ? { locale: requestedLocale } : {}),
      });

      if (result.maintenance) {
        const maintenance = await getMaintenanceState();
        if (maintenance) return buildMaintenanceResponse(new NextRequest(request), 'page', maintenance);
      }
      if (!result.accessGranted) {
        // Product is paid and no valid full-discount coupon was supplied (or the
        // coupon was rejected). Send them to the product page so they can buy.
        console.error(`[ProductAccess] Grant failed: ${result.error}`);
        safeRedirect(prodUrl, returnUrl);
        return;
      }
      if (!result.alreadyHadAccess) await claimFreeAttribution(adminClient, product.id, user.id, slug, grantRequestId);

      const propagatedSuccessUrl = successUrl ? resolveSafeRedirectPath(successUrl) : null;
      const qs = propagatedSuccessUrl
        ? `${statusUrl.includes('?') ? '&' : '?'}success_url=${encodeURIComponent(propagatedSuccessUrl)}`
        : '';
      safeRedirect(`${statusUrl}${qs}`, returnUrl);
      return;
    }

    if (!product.is_active && !product.archived_at) {
      safeRedirect(`${prefix}/my-products`);
      return;
    }

    // Claiming again from the form gives what was added to a free bundle since; the buyer is redirected either way.
    if (grantRequestId && product.is_active) {
      try {
        await grantFreeProductAccess(supabase, createAdminClient(), {
          product: { id: product.id, slug },
          user: { id: user.id, email: user.email ?? '' },
          couponCode: couponCode ?? undefined,
          ...(requestedLocale === 'pl' || requestedLocale === 'en' ? { locale: requestedLocale } : {}),
        });
      } catch (error) {
        console.error('[ProductAccess] Repeat claim failed:', error);
      }
    }

    // User has access - check content delivery type for redirect products
    const contentConfig = product.content_delivery_type === 'redirect'
      ? await loadProductContentConfig(createAdminClient(), product.id)
      : null;
    if (contentConfig?.redirect_url) {
      try {
        const redirectUrl = new URL(contentConfig.redirect_url);
        if (redirectUrl.protocol !== 'https:' && redirectUrl.protocol !== 'http:') {
          safeRedirect(prodUrl, returnUrl);
          return;
        }
        if (isInternalHostname(redirectUrl.hostname)) {
          safeRedirect(prodUrl, returnUrl);
          return;
        }
        redirect(redirectUrl.href);
      } catch (error) {
        if (error instanceof Error && error.message.includes('NEXT_REDIRECT')) throw error;
        safeRedirect(prodUrl, returnUrl);
        return;
      }
    } else {
      safeRedirect(prodUrl, returnUrl);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('NEXT_REDIRECT')) throw error;
    safeRedirect(prodUrl, returnUrl);
  }
}
