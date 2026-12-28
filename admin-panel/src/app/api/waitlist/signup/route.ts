import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { WebhookService } from '@/lib/services/webhook-service';
import { checkRateLimit, getRateLimitIdentifier } from '@/lib/rate-limiting';
import { canonicalizeEmailForBucket, withoutPlusTag } from '@/lib/security/email-canonical';
import { checkIdentityRateLimit } from '@/lib/security/identity-rate-limit';
import { isJsonContentType, isSessionWriteAllowed } from '@/lib/security/session-write-guard';
import { sanitizeForLog } from '@/lib/logger';
import { verifyCaptchaToken } from '@/lib/captcha/verify';
import { isValidEmailFormat } from '@/lib/validations/email-format';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { isMaintenanceActive, maintenanceErrorBody } from '@/lib/maintenance/guard';
import { findWaitlistProduct } from '@/lib/products/waitlist-product';

export async function POST(request: Request) {
  try {
    // SECURITY: Reject non-JSON Content-Type to prevent blind CSRF via text/plain forms
    if (!isJsonContentType(request)) {
      return NextResponse.json(
        { error: 'Content-Type must be application/json' },
        { status: 415 }
      );
    }

    if (await isMaintenanceActive()) return NextResponse.json(maintenanceErrorBody(), { status: 503 });

    // Rate limiting: 5 requests per 5 minutes (prevents webhook spam)
    const rateLimitOk = await checkRateLimit('waitlist_signup', 5, 300);
    if (!rateLimitOk) {
      return NextResponse.json(
        { error: 'Too many signup attempts. Please try again in a few minutes.' },
        { status: 429 }
      );
    }

    const body = await readJsonBody<{
      email?: string;
      productId?: string;
      productSlug?: string;
      captchaToken?: string;
      locale?: 'pl' | 'en';
    }>(request);
    const { email: bodyEmail, productId, productSlug, captchaToken } = body;

    // Validate productId is a UUID
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (typeof productId !== 'string' || !UUID_REGEX.test(productId)) {
      return NextResponse.json(
        { error: 'Invalid product ID format' },
        { status: 400 }
      );
    }

    const supabase = await createClient();

    // Three paths:
    //   1. Signed-in + no body email → trust session.email, skip captcha.
    //   2. Signed-in + body email   → user is opting to be notified at a
    //      different address; treat it as untrusted input — validate format
    //      and verify captcha just like the anonymous path.
    //   3. Anonymous → require body email + captcha.
    const { data: { user } } = await supabase.auth.getUser();
    let email: string;
    if (user?.email && !bodyEmail) {
      // The account address is used only for a request made by the shop's own pages.
      if (!isSessionWriteAllowed(request)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      email = user.email;
    } else {
      if (!bodyEmail) {
        return NextResponse.json(
          { error: 'Email and product ID are required' },
          { status: 400 }
        );
      }
      if (!isValidEmailFormat(bodyEmail)) {
        return NextResponse.json(
          { error: 'Invalid email format' },
          { status: 400 }
        );
      }
      const captchaResult = await verifyCaptchaToken(captchaToken);
      if (!captchaResult.success) {
        return NextResponse.json(
          { error: captchaResult.error || 'Security verification failed' },
          { status: 400 },
        );
      }
      email = bodyEmail;
    }

    // Fetch product details
    const { data: visible } = await supabase
      .from('products')
      .select('id, name, slug, price, currency, icon, enable_waitlist')
      .eq('id', productId)
      .maybeSingle();
    // Before the sale starts and after it ends the visitor's session does not see the product.
    const product = visible ?? await findWaitlistProduct({ id: productId });

    if (!product) {
      return NextResponse.json(
        { error: 'Product not found' },
        { status: 404 }
      );
    }

    // Verify waitlist is enabled for this product
    if (!product.enable_waitlist) {
      return NextResponse.json(
        { error: 'Waitlist is not enabled for this product' },
        { status: 400 }
      );
    }

    if (!await checkIdentityRateLimit('waitlist_email', `email:${canonicalizeEmailForBucket(email)}`, await getRateLimitIdentifier(), { perNetwork: 5, total: 20 }, 1440, `email:${withoutPlusTag(email)}`)) {
      return NextResponse.json({ error: 'Too many signup attempts. Please try again later.' }, { status: 429 });
    }

    // Trigger webhook for waitlist signup
    // Note: We're not storing in DB yet - that will be added later (see backlog)
    // Use admin client for webhook dispatch (anon client lacks access to webhook_endpoints)
    await WebhookService.trigger('waitlist.signup', {
      customer: {
        email,
        // Confirmed only for the signed-in account's own address; the seller's automation decides the rest.
        emailConfirmed: email.toLowerCase() === user?.email?.toLowerCase(),
        ...(body.locale === 'pl' || body.locale === 'en' ? { locale: body.locale } : {}),
      },
      product: {
        id: product.id,
        name: product.name,
        slug: product.slug || productSlug,
        price: product.price,
        currency: product.currency,
        icon: product.icon,
      }
    }, undefined, product.id);

    // Log the signup for debugging (can be removed in production)
    console.log(`[Waitlist] New signup: ${sanitizeForLog(email)} for product ${sanitizeForLog(product.name)} (${product.id})`);

    return NextResponse.json({
      success: true,
      message: 'Successfully signed up for waitlist',
    });
  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }
    console.error('[Waitlist] Error processing signup:', error);
    return NextResponse.json(
      { error: 'Failed to process waitlist signup' },
      { status: 500 }
    );
  }
}
