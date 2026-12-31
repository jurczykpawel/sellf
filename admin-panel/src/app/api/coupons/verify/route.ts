import { NextRequest, NextResponse } from 'next/server';
import { normalizeCouponCode } from '@/lib/coupons/normalize-code';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { holdingSessionId, ownCheckoutSessionId, pendingAccountSessions } from '@/lib/stripe/checkout-expiration';
import { checkRateLimit } from '@/lib/rate-limiting';
import { couponBudgetSpent, recordRejectedCouponAttempt } from '@/lib/coupons/rejection-limit';
import { COUPON_RATE_WINDOW_SECONDS, rateLimitedResponse } from '@/lib/api/rate-limited-response';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { isJsonContentType } from '@/lib/security/session-write-guard';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TOO_MANY = () => rateLimitedResponse(COUPON_RATE_WINDOW_SECONDS);

export async function POST(request: NextRequest) {
  try {
    if (!isJsonContentType(request)) {
      return NextResponse.json(
        { error: 'Content-Type must be application/json' },
        { status: 415 }
      );
    }

    const { code, productId, email, clientSecret, bindingToken } = await readJsonBody<any>(request);

    if (!code || typeof code !== 'string' || !productId || typeof productId !== 'string') {
      return NextResponse.json({ error: 'Code and Product ID are required' }, { status: 400 });
    }
    if (!UUID_REGEX.test(productId)) {
      return NextResponse.json({ error: 'Invalid Product ID format' }, { status: 400 });
    }
    if (email !== undefined && email !== null && typeof email !== 'string') {
      return NextResponse.json({ error: 'Invalid email format' }, { status: 400 });
    }

    const normalisedCode = normalizeCouponCode(code);

    // Every attempt counts per client; rejected answers also count per code
    // (recordRejectedCouponAttempt, below). The database function is called with
    // the server client, so these are the limits that apply to storefront visitors.
    const perSource = await checkRateLimit('coupon_verify', 30, 60);
    if (!perSource) return TOO_MANY();

    if (await couponBudgetSpent(normalisedCode)) return TOO_MANY();

    const supabase = await createClient();

    const { data: product, error: productError } = await supabase
      .from('products')
      .select('currency')
      .eq('id', productId)
      .single();

    if (productError || !product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    // A storefront check holds no use of a limited code; "Pay" does. What the buyer's own
    // session holds is free for them, also when they started it on another device.
    const { data: { user } } = await supabase.auth.getUser();
    const admin = createAdminClient();
    const ownSessionId = holdingSessionId(ownCheckoutSessionId(clientSecret, bindingToken, { userId: user?.id ?? null, productId }),
      user ? await pendingAccountSessions(admin, user.id, productId) ?? [] : []);
    const { data, error } = await admin.rpc('verify_coupon', {
      code_param: normalisedCode,
      product_id_param: productId,
      customer_email_param: email || null,
      currency_param: product.currency,
      reserve_param: false,
      p_session_id: ownSessionId ?? undefined,
    });

    if (error) {
      console.error('Coupon verification RPC error:', error);
      return NextResponse.json({ error: 'Verification failed' }, { status: 500 });
    }

    if (!data || typeof data !== 'object' || !(data as { valid?: boolean }).valid) {
      if (!(await recordRejectedCouponAttempt(normalisedCode))) return TOO_MANY();
      return NextResponse.json({ valid: false });
    }

    return NextResponse.json(data);
  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }
    console.error('Coupon verification API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
